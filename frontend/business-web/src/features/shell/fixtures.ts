// Made-up businesses and answers for the shell's tests and the dev-only fixture page (PP2b): no session, no network.
// Never imported by a production page (the fixture page refuses to render outside `next dev`).
import type { Transport } from '@/lib/api/client';
import type { ProviderContextValue } from './context';
import type { Business, ProviderRole } from './model';

export const FIXTURE_BUSINESSES: Business[] = [
  { orgId: '0190a0b0-0000-7000-8000-000000000001', name: 'Reza Auto Suspension', role: 'provider_owner', orgStatus: 'active', verification: 'pending' },
  { orgId: '0190a0b0-0000-7000-8000-000000000002', name: 'Pars Brake Centre', role: 'provider_staff', orgStatus: 'active', verification: 'verified' },
];

/** The fixture businesses with the first one at `role`. */
export function fixtureBusinesses(role: ProviderRole): Business[] {
  return FIXTURE_BUSINESSES.map((b, i) => (i === 0 ? { ...b, role } : b));
}

export function fixtureContext(businesses: Business[], select: (orgId: string) => void = () => {}): ProviderContextValue {
  return { businesses, active: businesses[0] ?? null, error: null, retry: () => {}, select };
}

const DAY_MS = 86_400_000;

/** A transport that answers the shell's calls: 3 unread notifications and a trial ending in `trialDays` days. */
export function fixtureTransport({ trialDays = 41, now = Date.now() }: { trialDays?: number; now?: number } = {}): Transport {
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  return async (r) => {
    switch (r.opId) {
      case 'notifications.unread_count':
        return Response.json({ count: 3 });
      case 'notifications.list':
        return Response.json({
          items: [
            { id: 'n1', template_key: 'appointment.request_received', template_params: {}, read_at: null, created_at: at(5), organization_context_id: FIXTURE_BUSINESSES[0]!.orgId },
            { id: 'n2', template_key: 'appointment.cancelled', template_params: {}, read_at: null, created_at: at(90), organization_context_id: FIXTURE_BUSINESSES[0]!.orgId },
            { id: 'n3', template_key: 'unknown.template', template_params: {}, read_at: at(10), created_at: at(600), organization_context_id: FIXTURE_BUSINESSES[0]!.orgId },
          ],
          next_cursor: null,
        });
      case 'notifications.mark_read':
        return Response.json({ updated: 1 });
      case 'subscription.org_get':
        return Response.json({ status: 'trial', trial_ends_at: new Date(now + trialDays * DAY_MS - 60_000).toISOString() });
      default:
        return new Response(JSON.stringify({ status: 404, code: 'NOT_FOUND', title: 'Not found', type: 'about:blank', request_id: 'fixture' }), {
          status: 404,
          headers: { 'content-type': 'application/problem+json' },
        });
    }
  };
}
