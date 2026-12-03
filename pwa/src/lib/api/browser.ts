// Browser transport (GD-09): same-origin calls to the BFF — api-host operations under /api, auth-host operations
// (the hosted sign-in, P4) under /id. Adds X-CSRF-Token on state changes (fetched once from /bff/csrf and refreshed
// once when the BFF refuses it), Accept-Language from the page language and CarPal-Timezone from the browser.
import { createApiClient, type ApiClient, type ApiClientOptions, type PowPurpose, type Transport } from './client';
import { solvePowChallenge } from './pow';

export interface CsrfSource {
  get(): Promise<string>;
  refresh(): Promise<string>;
}

export function createCsrfSource(doFetch: typeof fetch = (i, init) => fetch(i, init)): CsrfSource {
  let current: Promise<string> | undefined;
  const load = () =>
    (current = doFetch('/bff/csrf', { credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then(async (res) => {
        if (!res.ok) throw new Error(`csrf: ${res.status}`);
        return ((await res.json()) as { csrf_token: string }).csrf_token;
      })
      .catch((err: unknown) => {
        current = undefined;
        throw err;
      }));
  return { get: () => current ?? load(), refresh: load };
}

let shared: CsrfSource | undefined;

/**
 * The page's one CSRF source, shared by the typed client and the session helpers (intents, logout). Its first
 * /bff/csrf also creates the pre-session when the browser has none, so it runs before any other BFF call (P4 fix).
 */
export function sharedCsrfSource(): CsrfSource {
  return (shared ??= createCsrfSource());
}

/** After sign-out the BFF dropped the session: the next call fetches a new token (and pre-session). */
export function resetSharedCsrfSource(): void {
  shared = undefined;
}

const SAFE = new Set(['GET', 'HEAD']);

export function pageLocale(): string {
  return typeof document === 'undefined' ? 'fa' : document.documentElement.lang || 'fa';
}

export function browserTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

export function browserTransport(o: { csrf: CsrfSource; locale?: () => string; fetch?: typeof fetch }): Transport {
  const doFetch = o.fetch ?? ((i, init) => fetch(i, init));
  const locale = o.locale ?? pageLocale;
  return async (req) => {
    const prefix = req.host === 'auth' ? '/id' : '/api';
    // One pre-session per page: a first API call racing the first /bff/csrf would make the BFF create two sessions,
    // and whichever Set-Cookie arrived last would orphan the other's pending intents and sign-ins. So every api-host
    // call waits for the page's /bff/csrf (cached after the first), which creates the pre-session when there is none.
    if (req.host === 'api' && SAFE.has(req.method)) await o.csrf.get().catch(() => undefined);
    const send = async (refreshCsrf: boolean) => {
      const headers = new Headers(req.headers);
      headers.set('accept-language', locale());
      const tz = browserTimezone();
      if (tz) headers.set('carpal-timezone', tz);
      if (!SAFE.has(req.method) && req.host === 'api') headers.set('x-csrf-token', await (refreshCsrf ? o.csrf.refresh() : o.csrf.get()));
      return doFetch(`${prefix}${req.path}${req.search}`, {
        method: req.method,
        headers,
        credentials: 'same-origin',
        ...(req.body !== undefined ? { body: req.body } : {}),
        ...(req.signal ? { signal: req.signal } : {}),
      });
    };
    const res = await send(false);
    if (res.status === 403 && !SAFE.has(req.method) && req.host === 'api') {
      const reason = await res
        .clone()
        .json()
        .then((b: { code?: string; reason?: string }) => (b.code === 'CSRF_FAILED' ? b.reason : undefined))
        .catch(() => undefined);
      // The pre-session expired or was replaced (sign-in rotates it): fetch the new token once.
      if (reason === 'token' || reason === 'no_session') return send(true);
    }
    return res;
  };
}

interface SolvedPow {
  value: string;
  /** ms since the epoch; the backend keeps a challenge 5 minutes. */
  expiresAt: number;
}

async function solveFresh(purpose: PowPurpose, doFetch: typeof fetch): Promise<SolvedPow> {
  const res = await doFetch('/id/oauth/challenge', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ purpose }),
  });
  if (!res.ok) throw new Error(`pow challenge: ${res.status}`);
  const c = (await res.json()) as { challenge_id: string; prefix: string; difficulty_bits: number; expires_at?: string };
  const expiresAt = c.expires_at ? Date.parse(c.expires_at) : Date.now() + 4 * 60_000;
  return { value: `${c.challenge_id}.${await solvePowChallenge(c.prefix, c.difficulty_bits)}`, expiresAt };
}

/** A proof is used only while at least this much of its challenge's life is left. */
const POW_MARGIN_MS = 30_000;
const prefetched = new Map<PowPurpose, Promise<SolvedPow>>();

/**
 * Starts solving a proof for a coming call (PB-12 / NI-P13-13: the sign-in and sign-up forms call this when they open
 * in strict mode, so the solve runs while the person types). One proof per purpose is kept; each is used once.
 */
export function prefetchPow(purpose: PowPurpose, doFetch: typeof fetch = (i, init) => fetch(i, init)): Promise<void> {
  if (!prefetched.has(purpose)) {
    const p = solveFresh(purpose, doFetch);
    prefetched.set(purpose, p);
    p.catch(() => prefetched.get(purpose) === p && prefetched.delete(purpose));
  }
  return prefetched
    .get(purpose)!
    .then(() => undefined)
    .catch(() => undefined);
}

/** auth.pow_challenge through the /id proxy, solved off the main thread; a prefetched, unexpired proof first. */
export async function browserPow(purpose: PowPurpose, doFetch: typeof fetch = (i, init) => fetch(i, init)): Promise<string> {
  const ready = prefetched.get(purpose);
  if (ready) {
    prefetched.delete(purpose);
    const solved = await ready.catch(() => null);
    if (solved && solved.expiresAt - Date.now() > POW_MARGIN_MS) return solved.value;
  }
  return (await solveFresh(purpose, doFetch)).value;
}

export function createBrowserApiClient(o: Partial<ApiClientOptions> & { csrf?: CsrfSource } = {}): ApiClient {
  const csrf = o.csrf ?? sharedCsrfSource();
  return createApiClient({ transport: browserTransport({ csrf }), solvePow: (p) => browserPow(p), ...o });
}
