// Page security headers, copied from the admin console (itself adapted from pwa/src/server/security-headers.ts): a
// nonce-based strict CSP with Trusted Types, no framing, COOP/CORP same-origin, no referrer and private/no-store/noindex
// on every page (business pages carry customer data). The permissions policy and the media and map origins are the
// console's; PP1b.T4 reviews all of it against SEC-WEB-4. Pure functions; the proxy passes the nonce.

export interface CspOptions {
  nonce: string;
  /** next dev: React needs eval for its debug stacks and HMR talks over a WebSocket. */
  dev: boolean;
  https: boolean;
  /** Signed media URLs (the storage host): the media viewer of moderation cases shows display copies (AC8). */
  mediaOrigins?: readonly string[];
  /** The map style host (AC9 Locations tab): style, tiles, glyphs and sprites are fetched and drawn from it. */
  mapOrigins?: readonly string[];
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

/** Next.js's own client and bundler policies, plus the narrow 'default' policy of the boot script (src/lib/theme.ts). */
export const TRUSTED_TYPES_POLICIES = ['nextjs', 'nextjs#bundler', 'default'] as const;

export function contentSecurityPolicy(o: CspOptions): string {
  const join = (...parts: string[]) => parts.filter(Boolean).join(' ');
  const media = (o.mediaOrigins ?? []).join(' ');
  const map = (o.mapOrigins ?? []).join(' ');
  const directives: [string, string][] = [
    ['default-src', "'self'"],
    ['script-src', join("'self'", `'nonce-${o.nonce}'`, "'strict-dynamic'", o.dev ? "'unsafe-eval'" : '')],
    ['style-src', join("'self'", `'nonce-${o.nonce}'`)],
    ['img-src', join("'self'", 'data:', 'blob:', media, map)],
    ...(media ? ([['media-src', join("'self'", media)]] as [string, string][]) : []),
    ['font-src', "'self'"],
    ['connect-src', join("'self'", map, o.dev ? 'ws:' : '')],
    // Same-origin workers only (a map worker would be a static file under /_next/static/).
    ['worker-src', "'self'"],
    ['manifest-src', "'none'"],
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

/** Everything off except passkeys (WebAuthn get/create) on this origin. */
export const PERMISSIONS_POLICY =
  'publickey-credentials-get=(self), publickey-credentials-create=(self), geolocation=(), camera=(), microphone=(), payment=(), usb=(), display-capture=(), browsing-topics=()';

export function pageSecurityHeaders(o: CspOptions & { hsts: boolean }): Record<string, string> {
  return {
    'content-security-policy': contentSecurityPolicy(o),
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    'permissions-policy': PERMISSIONS_POLICY,
    'referrer-policy': 'no-referrer',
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
