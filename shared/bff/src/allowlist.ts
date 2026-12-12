// The route matcher of the /api forwarder and the /id proxy (SEC-WEB-5), shared by the apps on this package (provider
// plan PP2.T0, from pwa/src/server/bff/allowlist.ts). Each app decides its own audience: it passes its generated
// operation registry and a rule that admits a route (PWA: consumer routes and the named Workshop operations; business web
// app: consumer and organization routes). Everything the rule does not admit answers 404 at the BFF. This package does
// not import the contract, so the registry's types come in as parameters.

/** The parts of a generated operation route the matcher reads. */
export interface ContractRoute {
  host: string;
  path: string;
  pathParams: readonly string[];
}

/** The parts of a generated operation the matcher reads. */
export interface ContractOperation<R extends ContractRoute = ContractRoute> {
  method: string;
  routes: readonly R[];
}

export interface AllowedRoute<Id extends string = string, R extends ContractRoute = ContractRoute> {
  opId: Id;
  method: string;
  route: R;
  pattern: RegExp;
}

export type RouteMatch<Id extends string = string, R extends ContractRoute = ContractRoute> =
  | { kind: 'ok'; route: AllowedRoute<Id, R>; params: Record<string, string> }
  | { kind: 'method_not_allowed'; allow: string[] }
  | { kind: 'not_found' };

/** What the forwarder needs of an allowlist. */
export interface ApiAllowlist {
  match(method: string, path: string): RouteMatch;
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

/** The routes of `operations` that `admit` accepts, matched literal segments first. */
export class RouteAllowlist<Id extends string = string, R extends ContractRoute = ContractRoute> implements ApiAllowlist {
  readonly routes: readonly AllowedRoute<Id, R>[];

  constructor(operations: Readonly<Record<string, ContractOperation<R>>>, admit: (opId: Id, route: R) => boolean) {
    const routes: AllowedRoute<Id, R>[] = [];
    for (const [opId, op] of Object.entries(operations)) {
      for (const route of op.routes) {
        if (admit(opId as Id, route)) routes.push({ opId: opId as Id, method: op.method, route, pattern: compile(route.path) });
      }
    }
    // Literal segments win over parameters (e.g. /v1/me/vehicles/transfers before /v1/me/vehicles/{vehicle_id}).
    routes.sort((a, b) => literalWeight(b.route.path) - literalWeight(a.route.path));
    this.routes = routes;
  }

  match(method: string, path: string): RouteMatch<Id, R> {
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
 * "METHOD /path" of the auth-host operations the /id proxy passes to the auth host: every auth-host route of the
 * registry except the server-to-server token and revocation endpoints, which only the BFF itself calls.
 */
export function authBrowserRoutes(operations: Readonly<Record<string, ContractOperation>>): ReadonlySet<string> {
  return new Set(
    Object.entries(operations)
      .filter(([id, op]) => op.routes.some((r) => r.host === 'auth') && id !== 'auth.token' && id !== 'auth.revoke')
      .flatMap(([, op]) => op.routes.map((r) => `${op.method} ${r.path}`)),
  );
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
