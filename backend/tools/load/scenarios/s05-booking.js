// S-05 Booking flow (car owner side): find a provider (search.run), send an appointment request and cancel it again,
// so the open-request caps do not fill up during a long run; read the list. The advisory locks and capacity checks
// of appointments.create are the subject. Triage (TRIAGE=1) calls the AI provider: only when the backend's AI is a
// local mock, never a third-party model (TE-DQ-09). The provider-side transitions are run by the test team's provider
// accounts (README.md), not by this script.
import { check } from 'k6';
import { api, think } from '../lib/browser.js';
import { CITY, LOCALE, requirePwa } from '../lib/env.js';
import { owner } from '../lib/garage.js';
import { options as profile } from '../lib/profiles.js';
import { summary } from '../lib/summary.js';

requirePwa();

// A service term the rules interpreter maps to a category ("brake noise" reads as a shop name and finds no provider).
const QUERY = __ENV.QUERY || 'brake';

export const options = profile(['search.run', 'triage.start', 'appointments.create', 'appointments.transition', 'appointments.list']);

function provider() {
  const run = api(
    'POST',
    '/v1/search',
    { query_text: QUERY, search_mode: 'providers', entry_point: 'search_box', location: { mode: 'chosen_city', city_key: CITY } },
    { name: 'search.run' },
  );
  if (run.status !== 200) return null;
  const hit = (run.json('results') || []).find((r) => r.organization && (r.organization.roles || []).indexOf('provider') >= 0);
  return hit ? { orgId: hit.organization.id, locationId: hit.location ? hit.location.id : null } : null;
}

export default function booking() {
  const o = owner();
  if (!o) return;
  if (__ENV.TRIAGE === '1')
    check(
      api(
        'POST',
        '/v1/me/triage-sessions',
        { vehicle_id: o.vehicleId, text: 'Grinding noise when braking at low speed', locale: LOCALE },
        { name: 'triage.start', idem: true },
      ),
      {
        'triage started': (r) => r.status === 201 || r.status === 200,
      },
    );
  const p = provider();
  if (!check(p, { 'a provider was found': (x) => x !== null })) return;
  const start = new Date(Date.now() + (2 + Math.floor(Math.random() * 10)) * 86400000);
  start.setUTCHours(6, 0, 0, 0);
  const body = {
    provider_organization_id: p.orgId,
    ...(p.locationId ? { provider_location_id: p.locationId } : {}),
    vehicle_id: o.vehicleId,
    source: 'direct_search',
    appointment_type: 'diagnosis',
    service_mode: 'in_shop',
    description: 'Load test request: grinding noise when braking. Please ignore, it is cancelled at once.',
    content_locale: LOCALE,
    urgency_level: 'low',
    time_windows: [{ start_at: start.toISOString(), end_at: new Date(start.getTime() + 2 * 3600000).toISOString(), priority: 1 }],
    submit: true,
  };
  const made = api('POST', '/v1/me/appointments', body, { name: 'appointments.create', idem: true });
  check(made, {
    'request sent (201) or a cap/capacity answer': (r) => r.status === 201 || r.status === 409 || r.status === 422 || r.status === 429,
  });
  if (made.status === 201)
    check(
      api(
        'POST',
        `/v1/me/appointments/${made.json('id')}/transitions`,
        { to: 'cancelled', cancellation_reason: 'load test' },
        { name: 'appointments.transition', idem: true },
      ),
      { cancelled: (r) => r.status === 200 },
    );
  check(api('GET', '/v1/me/appointments?limit=20', undefined, { name: 'appointments.list' }), { 'list 200': (r) => r.status === 200 });
  think(2, 3);
}

export const handleSummary = summary('S-05');
