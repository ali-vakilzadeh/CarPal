// S-03 Sign-in storm: every iteration is a new browser that signs a seeded account in through the hosted sign-in
// (PoW, the BFF's token call with private_key_jwt and DPoP, a new BFF session), reads its session and signs out.
// The "08:00 after a restart" case: restart the backend, then run PROFILE=spike.
import { check } from 'k6';
import http from 'k6/http';
import { csrf, raw, think } from '../lib/browser.js';
import { signIn } from '../lib/auth.js';
import { PWA_URL, requirePwa } from '../lib/env.js';
import { options as profile } from '../lib/profiles.js';
import { summary } from '../lib/summary.js';
import { account } from '../lib/users.js';

requirePwa();

export const options = profile([
  'GET /bff/login',
  'GET /id/oauth/authorize',
  'POST /id/oauth/challenge',
  'auth.signin_password',
  'GET /id/oauth/authorize (resume)',
  'GET /bff/oauth/callback',
  'GET /bff/session',
  'POST /bff/logout',
]);

export default function storm() {
  const u = account();
  if (!signIn(u.email, u.password)) return;
  const session = raw(`${PWA_URL}/bff/session`, 'GET /bff/session');
  check(session, { 'session signed in': (r) => r.status === 200 && r.json('signed_in') === true });
  const out = http.post(`${PWA_URL}/bff/logout`, null, {
    headers: { origin: PWA_URL, 'sec-fetch-site': 'same-origin', 'x-csrf-token': csrf() || '' },
    redirects: 0,
    tags: { name: 'POST /bff/logout' },
  });
  check(out, { 'signed out': (r) => r.status < 400 });
  think(1, 0);
}

export const handleSummary = summary('S-03');
