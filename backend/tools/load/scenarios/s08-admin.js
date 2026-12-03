// S-08 Admin queues on a large data set: the console's staff reads through its BFF (/api → admin-api), with the
// Cookie header of a staff session signed in by hand (CONSOLE_COOKIE: staff sign-in needs a security key, which a
// load script cannot hold). Includes admin.orgs_search with possible_duplicate=true (about 1 s alone on 1,668
// organizations; T1.11 note from T0.2). Few VUs: the console has a handful of staff users (VUS=2..5).
import { check, sleep } from 'k6';
import http from 'k6/http';
import { CONSOLE_URL, requireConsole } from '../lib/env.js';
import { options as profile } from '../lib/profiles.js';
import { summary } from '../lib/summary.js';

requireConsole();

const COOKIE = __ENV.CONSOLE_COOKIE;
const base = { cookie: COOKIE, 'sec-fetch-site': 'same-origin', accept: 'application/json' };
let csrf = null;

function get(path, name) {
  return http.get(`${CONSOLE_URL}/api${path}`, { headers: base, redirects: 0, tags: { name } });
}

function post(path, body, name) {
  if (!csrf) {
    const r = http.get(`${CONSOLE_URL}/bff/csrf`, { headers: base, tags: { name: 'GET /bff/csrf' } });
    csrf = r.status === 200 ? r.json('csrf_token') : '';
  }
  return http.post(`${CONSOLE_URL}/api${path}`, JSON.stringify(body), {
    headers: { ...base, origin: CONSOLE_URL, 'content-type': 'application/json', 'x-csrf-token': csrf },
    redirects: 0,
    tags: { name },
  });
}

export const options = profile([
  'admin.verifications_queue',
  'admin.cases_list',
  'admin.dsr_queue',
  'admin.support_tickets_list',
  'admin.orgs_search',
  'admin.orgs_search (possible_duplicate)',
]);

export default function queues() {
  check(get('/v1/admin/verifications?limit=50', 'admin.verifications_queue'), { 'verifications 200': (r) => r.status === 200 });
  check(get('/v1/admin/moderation/cases?limit=50', 'admin.cases_list'), { 'moderation 200': (r) => r.status === 200 });
  check(get('/v1/admin/data-requests?limit=50', 'admin.dsr_queue'), { 'data requests 200': (r) => r.status === 200 });
  check(get('/v1/admin/support/tickets?limit=50', 'admin.support_tickets_list'), { 'support 200': (r) => r.status === 200 });
  check(post('/v1/admin/orgs/search', { city: 'Tehran', limit: 50 }, 'admin.orgs_search'), { 'orgs 200': (r) => r.status === 200 });
  check(post('/v1/admin/orgs/search', { possible_duplicate: true, limit: 50 }, 'admin.orgs_search (possible_duplicate)'), {
    'duplicates 200': (r) => r.status === 200,
  });
  sleep(Math.random() * 3 + 2);
}

export const handleSummary = summary('S-08');
