// The seeded load accounts (pnpm load:seed-users, tools/load/seed-users.ts): USERS_FILE, default ../data/users.json
// relative to the scenario scripts. Each VU takes its own account.
import { SharedArray } from 'k6/data';

const file = __ENV.USERS_FILE || '../data/users.json';
const data = new SharedArray('load users', () => {
  const j = JSON.parse(open(file));
  return [{ password: j.password, vehicle: j.vehicle }].concat(j.users);
});

export function account() {
  if (data.length < 2) throw new Error(`no accounts in ${file}: run pnpm load:seed-users <count> first`);
  const u = data[1 + ((__VU - 1) % (data.length - 1))];
  return { email: u.email, password: data[0].password };
}

export function vehicleTaxonomy() {
  return data[0].vehicle;
}
