// E2E helper (provider plan PP1b.T5): a verified CarPal user made through the real API, never SQL. Accounts are
// created in the CarPal app (the business web app only signs in, PRV-OQ-18), so this does what the app does: the code
// flow on the auth host as cp-mobile (a public client: no client key in either mode), sign-up with a proof of work in
// strict mode (SEC-BF-7), then the mailed verification link. Trimmed from frontend/admin-console/tests/e2e/app-user.ts.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type APIRequestContext } from '@playwright/test';

export const AUTH = process.env.CARPAL_E2E_AUTH_URL ?? 'http://127.0.0.1:8082';
const API = process.env.CARPAL_E2E_API_URL ?? 'http://127.0.0.1:8080';
const OUTBOX = join(import.meta.dirname, '..', '..', '..', '..', 'backend', '.data', 'outbox-mail.jsonl');
const CLIENT_ID = 'cp-mobile';
const CLIENT_HEADER = 'cp-mobile/1.0.0 (android 14)';
const REDIRECT = process.env.CARPAL_E2E_MOBILE_REDIRECT ?? 'https://carpals.ir/oauth/callback';
const b64 = (b: Buffer) => b.toString('base64url');

/** Skips the suite when the backend is not running (`pnpm int:env backend` or `pnpm dev` in backend/). */
export async function backendUp(request: APIRequestContext): Promise<boolean> {
  return request
    .get(`${API}/v1/health`, { timeout: 3_000 })
    .then((r) => r.ok())
    .catch(() => false);
}

export const now = () => new Date().toISOString();

interface Mail {
  at: string;
  to: string;
  template: string;
  variables: { link?: string; code?: string };
}

/** The newest mail of `template` to `to` after `since`. */
export async function readMail(to: string, template: string, since: string): Promise<Mail> {
  let found: Mail | undefined;
  await expect
    .poll(
      () => {
        if (!existsSync(OUTBOX)) return false;
        for (const line of readFileSync(OUTBOX, 'utf8').trim().split('\n').reverse()) {
          const m = JSON.parse(line) as Mail;
          if (m.to === to && m.template === template && m.at >= since) {
            found = m;
            return true;
          }
        }
        return false;
      },
      { timeout: 15_000, message: `${template} mail to ${to}` },
    )
    .toBe(true);
  return found!;
}

export const mailedCode = async (to: string, since: string) => (await readMail(to, 'identity.otp_code', since)).variables.code!;

function leadingZeroBits(hash: Buffer): number {
  let bits = 0;
  for (const byte of hash) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    return bits + Math.clz32(byte) - 24;
  }
  return bits;
}

/** auth.pow_challenge + a solution: the CarPal-PoW header value (strict mode). */
async function pow(): Promise<string> {
  const res = await fetch(`${AUTH}/oauth/challenge`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'carpal-client': CLIENT_HEADER },
    body: JSON.stringify({ purpose: 'anonymous' }),
  });
  if (!res.ok) throw new Error(`pow challenge: ${res.status} ${await res.text()}`);
  const c = (await res.json()) as { challenge_id: string; prefix: string; difficulty_bits: number };
  for (let i = 0; ; i++) {
    if (
      leadingZeroBits(
        createHash('sha256')
          .update(c.prefix + i)
          .digest(),
      ) >= c.difficulty_bits
    )
      return `${c.challenge_id}.${i}`;
    if (i % 20_000 === 0) await new Promise<void>((r) => setImmediate(r));
  }
}

async function attestationRequired(res: Response): Promise<boolean> {
  if (res.status !== 403) return false;
  const body = (await res
    .clone()
    .json()
    .catch(() => ({}))) as { code?: string };
  return body.code === 'ATTESTATION_REQUIRED';
}

/** A verified user with an email address and a password; returns the email. */
export async function createUser(prefix: string, name = 'Reza Example'): Promise<string> {
  const email = `pp1b-${prefix}-${randomUUID()}@test.carpal.app`;
  const verifier = b64(randomBytes(32));
  const authorize = `${AUTH}/oauth/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT,
    scope: 'openid offline_access',
    state: b64(randomBytes(24)),
    nonce: b64(randomBytes(24)),
    code_challenge: b64(createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
  })}`;
  const start = await fetch(authorize, { redirect: 'manual', headers: { 'carpal-client': CLIENT_HEADER } });
  expect(start.status, await start.clone().text()).toBe(302);
  const interaction = new URL(start.headers.get('location')!).searchParams.get('interaction_id')!;
  const cookie = (start.headers.getSetCookie()[0] ?? '').split(';')[0]!;
  const post = async (path: string, body: unknown) => {
    const send = async (work?: string) =>
      fetch(`${AUTH}${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'carpal-client': CLIENT_HEADER,
          'idempotency-key': randomUUID(),
          ...(cookie ? { cookie } : {}),
          ...(work ? { 'carpal-pow': work } : {}),
        },
        body: JSON.stringify(body),
      });
    const res = await send();
    return (await attestationRequired(res)) ? send(await pow()) : res;
  };

  const since = now();
  const signup = await post('/v1/auth/signup', {
    interaction_id: interaction,
    full_name: name,
    email,
    password: `winter tyres ${randomBytes(4).toString('hex')}`,
    locale: 'en',
    terms_version: '1.0',
    privacy_policy_version: '1.0',
  });
  expect(signup.status, await signup.text()).toBe(202);
  const link = (await readMail(email, 'identity.email_verification', since)).variables.link!;
  const verify = await post('/v1/auth/email/verify', { token: link.split('#')[1] });
  expect(verify.status, await verify.text()).toBe(200);
  return email;
}
