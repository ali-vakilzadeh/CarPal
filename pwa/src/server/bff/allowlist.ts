// The consumer audience of the forwarder (SEC-WEB-5, GD-08 amendment), derived from the generated registry: a route
// is forwarded when it is on the api host and either (a) is outside the organization scope /v1/orgs/{org_id}/… and
// admits a USR, PUB or LNK principal — routes that only name an organization as their target (follows, favourites,
// /v1/public/orgs/{org_id}/… reads) are consumer routes (P5 fix) —, (b) is a /v1/orgs/{org_id}/fleet/… route that
// admits DRV (fleet drivers use the PWA, P12), or (c) is the {org} route of an operation named in WORKSHOP_OPERATIONS
// (the CarPal Workshop route group /<locale>/provider, provider plan PRV-GD-01 and PRV-BR-08: a named list of
// operation ids, never a path prefix). Everything else — other {org} business routes, the admin plane, auth-host
// operations — answers 404 at the BFF.
// The matcher itself is shared with the business web app (@carpal/bff RouteAllowlist, provider plan PP2.T0).
import { OPERATIONS, type OperationId, type OperationRoute } from '@carpal/api-contracts';
import { RouteAllowlist, type AllowedRoute as SharedAllowedRoute, type RouteMatch as SharedRouteMatch } from '@carpal/bff';

export { isCanonicalPath } from '@carpal/bff';

/**
 * The provider operations the Workshop PWA calls on their /v1/orgs/{org_id}/… route (frontend/provider-dev-plan.json
 * PRV-BR-08 with the PW1 amendment). Operations of the Workshop whose routes are already consumer routes (onboarding.*,
 * org.create, media.*, jobs.get, notifications.* with organization_id, taxonomy, comments.*, reports.create) are not
 * listed: rule (a) admits them. Grouped by the stage that first needs them.
 */
export const WORKSHOP_OPERATIONS = [
  // PW1 shell and Today
  'org.get',
  'subscription.org_get',
  'provider.profile_get',
  'provider.appointments_list',
  'reviews.org_list',
  'review_approvals.list',
  'provider.portfolio_list',
  'provider.insights_get',
  // PW2 compact onboarding
  'org.locations_list',
  'org.location_create',
  'org.location_update',
  'org.location_pin_check',
  'geo.reverse',
  'org.consents_list',
  'org.consents_grant',
  'org.verification_submit',
  'provider.profile_put',
  'provider.publish',
  'provider.service_categories_list',
  'provider.service_category_create',
  'provider.coverage_list',
  'provider.coverage_create',
  'availability.rules_list',
  'availability.rule_create',
  // PW3 requests and PW4 update / close job
  'provider.appointments_get',
  'provider.appointments_update',
  'provider.appointments_transition',
  'pre_visit.provider_get',
  'provider.notes_list',
  'provider.note_create',
  'provider.participants_list',
  'provider.calendar',
  'ai.appointment_suggestions',
  // PW4 Close job: the invoice photo goes on a job log of the completed visit (PRV-BR-16 fallback; job-log reads stay PX1)
  'provider.job_log_create',
  // PW5 review replies and approvals
  'reviews.org_get',
  'review_responses.create',
  'review_responses.update',
  'review_responses.publish',
  'review_responses.delete',
  'review_approvals.answer',
  'ai.review_response_draft',
  // PW7 before/after photos (posts: the optional share to the feed)
  'provider.portfolio_create',
  'provider.portfolio_update',
  'provider.portfolio_consent_request',
  'provider.portfolio_publish',
  'ai.showcase_compose',
  'posts.create',
  'posts.publish',
] as const satisfies readonly OperationId[];

const WORKSHOP = new Set<string>(WORKSHOP_OPERATIONS);

export type AllowedRoute = SharedAllowedRoute<OperationId, OperationRoute>;
export type RouteMatch = SharedRouteMatch<OperationId, OperationRoute>;

const CONSUMER_PRINCIPALS = ['USR', 'PUB', 'LNK'];

export function isConsumerRoute(route: OperationRoute): boolean {
  if (route.host !== 'api') return false;
  const admits = (tags: string[]) => route.principals.some((alt) => alt.some((t) => tags.includes(t.tag)));
  if (!route.path.startsWith('/v1/orgs/{org_id}')) return admits(CONSUMER_PRINCIPALS);
  return route.path.startsWith('/v1/orgs/{org_id}/fleet/') && admits(['DRV']);
}

/** Rule (c): the organization route of a listed Workshop operation (never a fleet route, never another host). */
export function isWorkshopRoute(opId: string, route: OperationRoute): boolean {
  return (
    WORKSHOP.has(opId) &&
    route.host === 'api' &&
    (route.path === '/v1/orgs/{org_id}' || route.path.startsWith('/v1/orgs/{org_id}/')) &&
    !route.path.startsWith('/v1/orgs/{org_id}/fleet/')
  );
}

/** The PWA's audience: consumer routes (a, b) and the Workshop's organization routes (c). */
export class ConsumerAllowlist extends RouteAllowlist<OperationId, OperationRoute> {
  constructor(operations: Readonly<Record<string, (typeof OPERATIONS)[OperationId]>> = OPERATIONS) {
    super(operations, (opId, route) => isConsumerRoute(route) || isWorkshopRoute(opId, route));
  }
}
