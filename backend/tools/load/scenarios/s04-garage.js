// S-04 Garage mix: typical signed-in reads and writes with idempotency: vehicles list and get, mileage_add, reminders
// and documents. Seeded accounts (pnpm load:seed-users); each VU signs in once.
import { check } from 'k6';
import { api, think } from '../lib/browser.js';
import { requirePwa } from '../lib/env.js';
import { owner } from '../lib/garage.js';
import { options as profile } from '../lib/profiles.js';
import { summary } from '../lib/summary.js';

requirePwa();

export const options = profile([
  'vehicles.list',
  'vehicles.get',
  'vehicles.mileage_add',
  'reminders.list',
  'vehicles.documents_list',
  'vehicles.create',
]);

let km = 50000;

export default function garage() {
  const o = owner();
  if (!o) return;
  const v = o.vehicleId;
  check(api('GET', '/v1/me/vehicles?limit=20', undefined, { name: 'vehicles.list' }), { 'list 200': (r) => r.status === 200 });
  check(api('GET', `/v1/me/vehicles/${v}`, undefined, { name: 'vehicles.get' }), { 'get 200': (r) => r.status === 200 });
  km += 10 + Math.floor(Math.random() * 90);
  check(
    api(
      'POST',
      `/v1/me/vehicles/${v}/mileage`,
      { mileage_km: km, recorded_at: new Date().toISOString() },
      { name: 'vehicles.mileage_add', idem: true },
    ),
    {
      'mileage 2xx': (r) => r.status >= 200 && r.status < 300,
    },
  );
  check(api('GET', `/v1/me/vehicles/${v}/reminders?limit=20`, undefined, { name: 'reminders.list' }), {
    'reminders 200': (r) => r.status === 200,
  });
  check(api('GET', `/v1/me/vehicles/${v}/documents`, undefined, { name: 'vehicles.documents_list' }), {
    'documents 200': (r) => r.status === 200,
  });
  think(1, 3);
}

export const handleSummary = summary('S-04');
