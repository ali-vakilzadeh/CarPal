// Copied from pwa/src/server/bff/allowlist.ts (PP1.T2, copy-now decision 2026-12-12; one shared BFF package later,
// R-01/GD-03). Portal change: the audience below instead of the PWA's named Workshop list.
// The portal audience of the forwarder (SEC-WEB-5: "portal BFF: adds {org}"), derived from the generated registry: a
// route is forwarded when it is on the api host and either (a) is a consumer route — outside the organization scope
// /v1/orgs/{org_id}/… and admitting a USR, PUB or LNK principal ({me}, {pub}: the signed-in member's own account,
// organization creation, onboarding, media, public reads) — or (b) is an organization route /v1/orgs/{org_id} or
// below it (provider, vendor and fleet portals; the API checks the membership role, SEC-AZ-2). Everything else — the
// admin plane (admin-api host), auth-host and storage operations — answers 404 at the BFF.
import { OPERATIONS, type OperationId, type OperationRoute } from '@carpal/api-contracts';
export interface AllowedRoute {
  opId: OperationId;
  method: string;
  route: OperationRoute;
  pattern: RegExp;
}

export type RouteMatch =
  | { kind: 'ok'; route: AllowedRoute; params: Record<string, string> }
  | { kind: 'method_not_allowed'; allow: string[] }
  | { kind: 'not_found' };

const CONSUMER_PRINCIPALS = ['USR', 'PUB', 'LNK'];

export function isConsumerRoute(route: OperationRoute): boolean {
  if (route.host !== 'api') return false;
  const admits = (tags: string[]) => route.principals.some((alt) => alt.some((t) => tags.includes(t.tag)));
  if (!route.path.startsWith('/v1/orgs/{org_id}')) return admits(CONSUMER_PRINCIPALS);
  return route.path.startsWith('/v1/orgs/{org_id}/fleet/') && admits(['DRV']);
}

/** Rule (b): an organization route on the api host (fleet routes included: the fleet portal is a portal too). */
export function isOrgRoute(route: OperationRoute): boolean {
  return route.host === 'api' && (route.path === '/v1/orgs/{org_id}' || route.path.startsWith('/v1/orgs/{org_id}/'));
}

export function isPortalRoute(route: OperationRoute): boolean {
  return isConsumerRoute(route) || isOrgRoute(route);
}

/** Path parameter values: one non-empty segment of unreserved or percent-encoded characters (ids, slugs, keys). */
const SEGMENT = '((?:[A-Za-z0-9._~-]|%[0-9A-Fa-f]{2})+)';

function compile(path: string): RegExp {
  const source = path
    .split('/')
    .map((part) => (/^\{[a-z_]+\}$/.test(part) ? SEGMENT : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('/');
  return new RegExp(`^${source}$`);
}

export class PortalAllowlist {
  readonly routes: readonly AllowedRoute[];

  constructor(operations: Readonly<Record<string, (typeof OPERATIONS)[OperationId]>> = OPERATIONS) {
    const routes: AllowedRoute[] = [];
    for (const [opId, op] of Object.entries(operations)) {
      for (const route of op.routes) {
        if (isPortalRoute(route)) routes.push({ opId: opId as OperationId, method: op.method, route, pattern: compile(route.path) });
      }
    }
    // Literal segments win over parameters (e.g. /v1/me/vehicles/transfers before /v1/me/vehicles/{vehicle_id}).
    routes.sort((a, b) => literalWeight(b.route.path) - literalWeight(a.route.path));
    this.routes = routes;
  }

  match(method: string, path: string): RouteMatch {
    const allow = new Set<string>();
    for (const r of this.routes) {
      const m = r.pattern.exec(path);
      if (!m) continue;
      if (r.method !== method) {
        allow.add(r.method);
        continue;
      }
      const params: Record<string, string> = {};
      r.route.pathParams.forEach((name, i) => (params[name] = m[i + 1]!));
      return { kind: 'ok', route: r, params };
    }
    return allow.size ? { kind: 'method_not_allowed', allow: [...allow] } : { kind: 'not_found' };
  }
}

function literalWeight(path: string): number {
  return path.split('/').filter((p) => p && !p.startsWith('{')).length;
}

/**
 * Rejects paths that could mean something else upstream than they mean here: encoded slashes or backslashes, dot
 * segments, empty segments, and anything outside printable ASCII.
 */
export function isCanonicalPath(path: string): boolean {
  if (!/^\/[\x21-\x7e]*$/.test(path)) return false;
  if (/%2f|%5c|\\/i.test(path)) return false;
  return path
    .split('/')
    .slice(1)
    .every((seg) => seg !== '' && seg !== '.' && seg !== '..' && !/^%2e/i.test(seg));
}
