// CarPal Workshop notifications (provider-dev-plan PW8.T2, surfaces.workshop_pwa.push_and_deep_links): which
// notification templates belong to a business and so open inside the Workshop. Pure and shared: the worker uses it to
// route a push click, features/provider re-exports it for the bell and the notifications list. The worker bundle
// cannot import features/, so the list lives here.

/** Templates a provider business receives (backend modules/notification/domain/routing.ts). */
export const WORKSHOP_TEMPLATE_KEYS = [
  'appointment.request_received',
  'appointment.customer_message',
  'appointment.delay',
  'appointment.cancelled',
  'appointment.status_updated',
  'review.received',
  'review.approval_needed',
  'review.approval_reminder',
  'organization.verified',
  'organization.location_corrected',
  'organization.verification_info_requested',
  'organization.verification_rejected',
  'organization.profile_corrected',
] as const;

const WORKSHOP_TEMPLATES = new Set<string>(WORKSHOP_TEMPLATE_KEYS);
export const isWorkshopTemplate = (key: string) => WORKSHOP_TEMPLATES.has(key);

/**
 * Templates only a provider ever receives (routing.ts PROVIDER-only), so a push without an organization context is
 * still a business push. The others (cancelled, status_updated, customer_message, review.received) also reach
 * customers; without an organization_context_id (DI-71) they open the consumer list, which hands a business row on to
 * the Workshop list.
 */
const PROVIDER_ONLY = new Set<string>(['appointment.request_received', 'appointment.delay']);
export const isProviderOnlyTemplate = (key: string) => PROVIDER_ONLY.has(key);

/** The Workshop notifications list, opening one notification (and its business, when the push names it). */
export function workshopNotificationsPath(locale: string, notificationId: string | null, orgId?: string | null): string {
  const q = new URLSearchParams();
  if (notificationId) q.set('open', notificationId);
  if (orgId) q.set('org', orgId);
  const qs = q.toString();
  return `/${locale}/provider/notifications${qs ? `?${qs}` : ''}`;
}

/** A path inside the Workshop: /<locale>/provider and below. */
export function isWorkshopPath(path: string): boolean {
  return /^\/[a-z]{2}\/provider(?:[/?#]|$)/.test(path);
}
