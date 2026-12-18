// Page security headers of the business origin (SEC-WEB-4, provider plan PP1b.T4; copied from the admin console, itself
// adapted from pwa/src/server/security-headers.ts): a nonce-based strict CSP with Trusted Types, no framing, COOP/CORP
// same-origin, Referrer-Policy strict-origin-when-cross-origin (as SEC-WEB-4 and the PWA: another site sees the origin,
// never a path, interaction id or business id), and private/no-store/noindex on every page (business pages carry
// customer data). Every browser feature is off but passkey sign-in: geolocation and camera belong to the consumer origin
// only (SEC-WEB-4), and passkeys are created in the PWA, so publickey-credentials-create stays off. The only third-party
// origins are the storage host of signed display links and, when an operator configures a map style
// (CARPAL_WEB_MAP_STYLE_URL, PP3), its host for the style and tiles. Pure functions; the proxy passes the nonce.

export interface CspOptions {
  nonce: string;
  /** next dev: React needs eval for its debug stacks and HMR talks over a WebSocket. */
  dev: boolean;
  https: boolean;
  /** The storage host: display copies of photos and portfolio media, and the signed PUT of an upload. */
  mediaOrigins?: readonly string[];
  /** Map style and tile host (PP3 location step): only an explicitly configured style; none by default. */
  tileOrigins?: readonly string[];
}

/** The origin of a URL for a CSP source list ([] for an empty or invalid value). */
export function originsOf(url: string | undefined): string[] {
  if (!url) return [];
  try {
    return [new URL(url).origin];
  } catch {
    return [];
  }
}

/**
 * Next.js's own client and bundler policies, the narrow 'default' policy of the boot script (src/lib/theme.ts) and
 * 'carpal-sw', which only ever returns '/sw.js' for the service worker's registration (features/pwa/runtime.tsx, PP13).
 */
export const TRUSTED_TYPES_POLICIES = ['nextjs', 'nextjs#bundler', 'default', 'carpal-sw'] as const;

export function contentSecurityPolicy(o: CspOptions): string {
  const join = (...parts: string[]) => parts.filter(Boolean).join(' ');
  const media = (o.mediaOrigins ?? []).join(' ');
  const tiles = (o.tileOrigins ?? []).join(' ');
  const directives: [string, string][] = [
    ['default-src', "'self'"],
    ['script-src', join("'self'", `'nonce-${o.nonce}'`, "'strict-dynamic'", o.dev ? "'unsafe-eval'" : '')],
    ['style-src', join("'self'", `'nonce-${o.nonce}'`)],
    ['img-src', join("'self'", 'data:', 'blob:', media, tiles)],
    ...(media ? ([['media-src', join("'self'", media)]] as [string, string][]) : []),
    ['font-src', "'self'"],
    // The storage host also takes the signed PUT of an upload (the onboarding photos, PP4.T1; SEC-UP-1).
    ['connect-src', join("'self'", media, tiles, o.dev ? 'ws:' : '')],
    // Same-origin workers only: the proof-of-work worker of the sign-in, MapLibre's worker (a /_next/static/ file) and
    // the service worker /sw.js (PP13).
    ['worker-src', "'self'"],
    // The web app manifest /manifests/<locale>.webmanifest (PP13.T1).
    ['manifest-src', "'self'"],
    ['frame-src', "'none'"],
    ['object-src', "'none'"],
    ['base-uri', "'none'"],
    ['form-action', "'self'"],
    ['frame-ancestors', "'none'"],
  ];
  // Next.js dev (React refresh, the error overlay) assigns HTML and script URLs without a policy; production does not.
  if (!o.dev) {
    directives.push(['require-trusted-types-for', "'script'"]);
    directives.push(['trusted-types', TRUSTED_TYPES_POLICIES.join(' ')]);
  }
  if (o.https) directives.push(['upgrade-insecure-requests', '']);
  return directives.map(([k, v]) => (v ? `${k} ${v}` : k)).join('; ');
}

/** Everything off except passkey sign-in (WebAuthn get) on this origin (SEC-WEB-4). */
export const PERMISSIONS_POLICY =
  'publickey-credentials-get=(self), publickey-credentials-create=(), geolocation=(), camera=(), microphone=(), payment=(), usb=(), display-capture=(), browsing-topics=()';

export function pageSecurityHeaders(o: CspOptions & { hsts: boolean }): Record<string, string> {
  return {
    'content-security-policy': contentSecurityPolicy(o),
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    'permissions-policy': PERMISSIONS_POLICY,
    'referrer-policy': 'strict-origin-when-cross-origin',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    // GD-12: never cached by the browser or a proxy, never indexed.
    'cache-control': 'private, no-store',
    'x-robots-tag': 'noindex, nofollow',
    ...(o.hsts ? { 'strict-transport-security': 'max-age=63072000; includeSubDomains' } : {}),
  };
}

/** A fresh nonce per response: 128 random bits, base64. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
