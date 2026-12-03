// A signed-in car owner for S-04, S-05 and S-06: each VU signs its seeded account in once (the session cookie stays
// in its jar across iterations) and keeps one vehicle, adding it through vehicles.create when the account has none.
import { check } from 'k6';
import { api } from './browser.js';
import { signIn } from './auth.js';
import { account, vehicleTaxonomy } from './users.js';

let signedIn = false;
let vehicleId = null;

export function owner() {
  if (!signedIn) {
    const u = account();
    signedIn = signIn(u.email, u.password);
    if (!signedIn) return null;
  }
  if (!vehicleId) {
    const list = api('GET', '/v1/me/vehicles?limit=5', undefined, { name: 'vehicles.list' });
    if (list.status === 401) {
      signedIn = false;
      return null;
    }
    const items = list.status === 200 ? list.json('items') || [] : [];
    if (items.length) vehicleId = items[0].id;
    else {
      const t = vehicleTaxonomy();
      if (!t) throw new Error('users file has no vehicle taxonomy pair (pnpm load:seed-users prints why)');
      const made = api(
        'POST',
        '/v1/me/vehicles',
        { brand_node_id: t.brand_node_id, model_node_id: t.model_node_id, year: 2018, nickname: `Load ${__VU}`, mileage_km: 50000 },
        { name: 'vehicles.create', idem: true },
      );
      check(made, { 'vehicle added': (r) => r.status === 201 });
      vehicleId = made.status === 201 ? made.json('id') : null;
    }
  }
  return vehicleId ? { vehicleId } : null;
}
