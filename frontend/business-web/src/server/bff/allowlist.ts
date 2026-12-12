// The business web app's audience (provider plan PP1.T2), on the shared route matcher of @carpal/bff (PP2.T0).
// The portal audience of the forwarder (SEC-WEB-5: "portal BFF: adds {org}"), derived from the generated registry: a
// route is forwarded when it is on the api host and either (a) is a consumer route — outside the organization scope
// /v1/orgs/{org_id}/… and admitting a USR, PUB or LNK principal ({me}, {pub}: the signed-in member's own account,
// organization creation, onboarding, media, public reads) — or (b) is an organization route /v1/orgs/{org_id} or
// below it (provider, vendor and fleet portals; the API checks the membership role, SEC-AZ-2). Everything else — the
// admin plane (admin-api host), auth-host and storage operations — answers 404 at the BFF.
import { OPERATIONS, type OperationId, type OperationRoute } from '@carpal/api-contracts';
import { RouteAllowlist, type AllowedRoute as SharedAllowedRoute, type RouteMatch as SharedRouteMatch } from '@carpal/bff';

export { isCanonicalPath } from '@carpal/bff';
export type AllowedRoute = SharedAllowedRoute<OperationId, OperationRoute>;
export type RouteMatch = SharedRouteMatch<OperationId, OperationRoute>;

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

/** The portal audience: consumer routes (a) and organization routes (b). */
export class PortalAllowlist extends RouteAllowlist<OperationId, OperationRoute> {
  constructor(operations: Readonly<Record<string, (typeof OPERATIONS)[OperationId]>> = OPERATIONS) {
    super(operations, (_opId, route) => isPortalRoute(route));
  }
}
