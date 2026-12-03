// A browser as the PWA's BFF sees it (BE-Integration-plan T1.11): k6's per-VU cookie jar holds the session cookies,
// state-changing /api calls carry Origin, Sec-Fetch-Site and the CSRF token of /bff/csrf, IDEM operations an
// Idempotency-Key. Every request is tagged with its route, so the result file can be read per call. 429 answers are
// counted in rate_limited (the `limits` profile expects them; README.md).
import crypto from 'k6/crypto';
import { sleep } from 'k6';
import http from 'k6/http';
import { Counter } from 'k6/metrics';
import { PROFILE, PWA_URL } from './env.js';

// The limits profile expects 429: it is not an error there.
if (PROFILE === 'limits') http.setResponseCallback(http.expectedStatuses({ min: 200, max: 399 }, 429));

export const rateLimited = new Counter('rate_limited');

const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' };
let csrfToken = null;

export function uuid() {
  const b = new Uint8Array(crypto.randomBytes(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function counted(res) {
  if (res.status === 429) rateLimited.add(1);
  // DEBUG=1: every answer of 400 and above on the console (smoke runs).
  if (__ENV.DEBUG === '1' && res.status >= 400)
    console.warn(`${res.status} ${res.request.method} ${res.url} ${String(res.body).slice(0, 200)}`);
  return res;
}

/** An absolute URL from a Location header (the BFF and the auth host send both forms). */
export function absolute(location) {
  return /^https?:\/\//.test(location) ? location : `${PWA_URL}${location}`;
}

/** A server-rendered page, as a navigation. */
export function page(path, name) {
  return counted(
    http.get(`${PWA_URL}${path}`, {
      headers: { ...SAME_ORIGIN, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', accept: 'text/html' },
      tags: { name: name || `GET ${path}` },
    }),
  );
}

/** GET without following redirects (sign-in flow). */
export function raw(url, name) {
  return counted(http.get(url, { headers: SAME_ORIGIN, redirects: 0, tags: { name } }));
}

export function csrf() {
  if (!csrfToken) {
    const res = http.get(`${PWA_URL}/bff/csrf`, { headers: SAME_ORIGIN, tags: { name: 'GET /bff/csrf' } });
    csrfToken = res.status === 200 ? res.json('csrf_token') : null;
  }
  return csrfToken;
}

/** Forget the session of this VU (a new visitor on the next request). */
export function resetSession() {
  csrfToken = null;
  http.cookieJar().clear(PWA_URL);
}

/** A typed-client call through the BFF: api('POST', '/v1/search', body, { name: 'search.run', idem: true }). */
export function api(method, path, body, o = {}) {
  const headers = { ...SAME_ORIGIN, accept: 'application/json', ...(o.headers || {}) };
  if (method !== 'GET') {
    headers.origin = PWA_URL;
    headers['content-type'] = 'application/json';
    const token = csrf();
    if (token) headers['x-csrf-token'] = token;
  }
  if (o.idem) headers['idempotency-key'] = uuid();
  return counted(
    http.request(method, `${PWA_URL}/api${path}`, body === undefined ? null : JSON.stringify(body), {
      headers,
      redirects: 0,
      tags: { name: o.name || `${method} ${path}` },
    }),
  );
}

/** A call through the /id proxy to the auth host (hosted sign-in): Origin, Idempotency-Key and, for ATT, PoW. */
export function id(path, body, o = {}) {
  const headers = {
    ...SAME_ORIGIN,
    origin: PWA_URL,
    accept: 'application/json',
    'content-type': 'application/json',
    'idempotency-key': uuid(),
    ...(o.pow ? { 'carpal-pow': o.pow } : {}),
  };
  return counted(
    http.post(`${PWA_URL}/id${path}`, JSON.stringify(body), { headers, redirects: 0, tags: { name: o.name || `POST /id${path}` } }),
  );
}

/** Think time between steps; none in the limits profile, which must outrun the rate limits. */
export function think(min, spread) {
  if (PROFILE !== 'limits') sleep(min + Math.random() * spread);
}
