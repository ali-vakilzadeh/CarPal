// The hosted sign-in as the PWA plays it (pwa/src/features/auth; the strict suite hosted-signin.int.test.ts):
// /bff/login → /id/oauth/authorize → /id/signin?interaction_id=… → POST /id/v1/auth/signin (with PoW) → the authorize
// URL again (the resume) → /bff/oauth/callback → the session cookie. Sign-up stops at "verify_email": the code goes
// to the mailbox, which a load script cannot read (README.md, S-02).
import { check } from 'k6';
import { absolute, api, id, raw, resetSession } from './browser.js';
import { LOCALE, PWA_URL } from './env.js';
import { powHeader } from './pow.js';

/** Starts a hosted sign-in; returns the interaction and the authorize URL to resume with. */
export function startSignin(screen) {
  const q = `return_to=${encodeURIComponent(`/${LOCALE}/garage`)}${screen === 'signup' ? '&screen=signup' : ''}`;
  const login = raw(`${PWA_URL}/bff/login?${q}`, 'GET /bff/login');
  const authorize = absolute(login.headers.Location || '');
  const toSignin = raw(authorize, 'GET /id/oauth/authorize');
  const m = /interaction_id=([^&]+)/.exec(toSignin.headers.Location || '');
  if (!check(toSignin, { 'authorize sends to the hosted sign-in': () => !!m })) return null;
  return { interaction: decodeURIComponent(m[1]), authorize };
}

/** Signs a fresh session in with an email and password; true when the BFF session is signed in. */
export function signIn(email, password) {
  resetSession();
  const s = startSignin('signin');
  if (!s) return false;
  const res = id(
    '/v1/auth/signin',
    { interaction_id: s.interaction, email, password },
    { pow: powHeader('signin'), name: 'auth.signin_password' },
  );
  if (__ENV.DEBUG === '1') console.log(`signin ${res.status} ${String(res.body).slice(0, 200)}`);
  if (!check(res, { 'sign-in answers complete': (r) => r.status === 200 && r.json('next') === 'complete' })) return false;
  const back = raw(s.authorize, 'GET /id/oauth/authorize (resume)');
  const cb = back.headers.Location || '';
  if (__ENV.DEBUG === '1') console.log(`resume ${back.status} ${cb.slice(0, 160)}`);
  if (!check(back, { 'resume goes to the callback': () => cb.indexOf('/bff/oauth/callback') >= 0 })) return false;
  const done = raw(absolute(cb), 'GET /bff/oauth/callback');
  if (__ENV.DEBUG === '1') console.log(`callback ${done.status} ${done.headers.Location || ''} ${String(done.body).slice(0, 160)}`);
  return check(done, { 'callback signs in': (r) => r.status === 302 || r.status === 303 });
}

const versions = {};
/** The version in force of a policy text (policy.current), cached per VU. */
export function policyVersion(key) {
  if (!versions[key]) {
    const res = api('GET', `/v1/policies/${key}`, undefined, { name: 'policy.current', headers: { 'accept-language': LOCALE } });
    versions[key] = res.status === 200 ? res.json('policy_version') : null;
  }
  return versions[key];
}
