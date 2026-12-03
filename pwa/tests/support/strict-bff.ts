// Strict mode for the BFF integration suites (PWA PB-08, R-11; backend/BE-Integration-plan.json T1.04), like the
// console's bff.int.test.ts: with CARPAL_STRICT_AUTH=1 and CARPAL_PWA_CLIENT_PRIVATE_JWKS (both set by
// `pnpm int:env clients pwa` in backend/), the test BFF signs its /oauth/token calls with the cp-web-consumer and cp-ssr
// keys (private_key_jwt), binds its tokens with DPoP, solves PoW before ATT grants, and states the visitor's address
// in CarPal-Forwarded-Client (PB-12). Without them the suites run against `pnpm int:env backend --lite` as before.
import { OPERATIONS, type OperationId } from '@carpal/api-contracts';
import type { JWK } from 'jose';
import { POW_PURPOSE, type PowPurpose } from '@/lib/api/client';
import {
  forwardedClientSigner,
  noClientAuthentication,
  privateKeyJwt,
  type Bff,
  type ClientAuthentication,
  type ForwardedClientSigner,
} from '@/server/bff';
import { Browser } from '@/server/bff/test-support';

export const STRICT = process.env.CARPAL_STRICT_AUTH === '1';

type ClientKey = JWK & { kid: string; crv?: string };

const KEYS: Record<string, ClientKey> = process.env.CARPAL_PWA_CLIENT_PRIVATE_JWKS
  ? (JSON.parse(process.env.CARPAL_PWA_CLIENT_PRIVATE_JWKS) as Record<string, ClientKey>)
  : {};

if (STRICT && (!KEYS['cp-web-consumer'] || !KEYS['cp-ssr']))
  throw new Error('strict mode needs CARPAL_PWA_CLIENT_PRIVATE_JWKS with the cp-web-consumer and cp-ssr keys (pnpm int:env clients pwa)');

const alg = (k: ClientKey) => (k.crv === 'Ed25519' ? 'EdDSA' : 'ES256');

/** createBff options for the current mode: client authentication and the forwarded-client signer in strict mode. */
export function strictOptions(): { clientAuth?: (clientId: string) => ClientAuthentication; forwardedClient?: ForwardedClientSigner } {
  if (!STRICT) return {};
  return {
    clientAuth: (clientId) => {
      const key = KEYS[clientId];
      return key ? privateKeyJwt(key, alg(key)) : noClientAuthentication;
    },
    forwardedClient: forwardedClientSigner(KEYS['cp-web-consumer']!, alg(KEYS['cp-web-consumer']!), 'cp-web-consumer'),
  };
}

/** The cp-ssr signer, for the server-rendering calls the suites make directly. */
export function ssrSigner(): ForwardedClientSigner | undefined {
  const key = KEYS['cp-ssr'];
  return STRICT && key ? forwardedClientSigner(key, alg(key), 'cp-ssr') : undefined;
}

/** "POST /v1/auth/signup" → 'signup' etc.: the ATT operations a browser sends through /id. */
const POW_BY_ROUTE = new Map<string, PowPurpose>(
  Object.entries(POW_PURPOSE).flatMap(([opId, purpose]) =>
    OPERATIONS[opId as OperationId].routes
      .filter((r) => r.host === 'auth')
      .map((r) => [`${OPERATIONS[opId as OperationId].method} ${r.path}`, purpose]),
  ),
);

/** In strict mode the CarPal-PoW header for a browser call through /id that needs one (as the PWA sends it up front). */
export async function powFor(bff: Bff, method: string, path: string): Promise<Record<string, string>> {
  if (!STRICT || !path.startsWith('/id/')) return {};
  const purpose = POW_BY_ROUTE.get(`${method.toUpperCase()} ${path.slice('/id'.length).split('?')[0]}`);
  return purpose ? { 'carpal-pow': await bff.tokenClient.pow('cp-web-consumer', purpose) } : {};
}

/**
 * A test browser as the Next.js server sees it: X-Forwarded-For carries the visitor's address (Next.js fills it with
 * the socket address, nginx appends the client's), and in strict mode ATT calls through /id carry their proof of work.
 */
export class StrictBrowser extends Browser {
  readonly #bff: Bff;
  constructor(
    bff: Bff,
    origin?: string,
    readonly visitorIp = '198.51.100.10',
  ) {
    super(bff, origin);
    this.#bff = bff;
  }

  override async fetch(path: string, init: RequestInit & { site?: string; noOrigin?: boolean } = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (!headers.has('x-forwarded-for')) headers.set('x-forwarded-for', this.visitorIp);
    for (const [k, v] of Object.entries(await powFor(this.#bff, init.method ?? 'GET', path))) if (!headers.has(k)) headers.set(k, v);
    return super.fetch(path, { ...init, headers });
  }
}

/**
 * The version in force of a policy text (policy.current through the BFF, as the sign-up and consent screens read it,
 * PB-01/PB-02): the backend refuses any other version with 409 POLICY_VERSION_OUTDATED (S15-D5).
 */
export async function policyVersion(browser: Browser, key: string, locale = 'en'): Promise<string> {
  const res = await browser.fetch(`/api/v1/policies/${key}`, { headers: { 'accept-language': locale } });
  if (!res.ok) throw new Error(`policy.current ${key}: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { policy_version: string }).policy_version;
}
