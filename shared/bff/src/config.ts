// BFF configuration, passed in by the host app (its src/server/bff-runtime.ts builds it from the app's environment).
// Nothing here reads process.env, so the BFF can move to backend/api-gateway unchanged (GD-03, BA-23). One config shape
// for the apps on this package (provider plan PP2.T0): the PWA (cp-web-consumer, with cp-ssr and guests) and the business
// web app (cp-web-portal, signed-in users only).

export interface BffConfig {
  /** Public origin of the app, e.g. http://localhost:3000 (Origin check, redirect URI, cookie scope). */
  origin: string;
  /** Internal base URLs of the backend hosts (no trailing slash). */
  apiUrl: string;
  authUrl: string;
  /** Audience URL of the API host (DPoP htu in strict mode; backend CARPAL_API_AUDIENCE). */
  apiAudience: string;
  /** OAuth client of the browser sessions (backend libs/auth CLIENTS): cp-web-consumer (PWA), cp-web-portal (business web app). */
  clientId: string;
  /** Client of server rendering's public reads (PWA: cp-ssr); absent where no page reads the API without a user. */
  ssrClientId?: string;
  /**
   * true (PWA): a guest's first API call creates a pre-session holding an anonymous token (GD-07 b). false (business
   * web app): an API call without a signed-in user answers 401 UNAUTHENTICATED, as the admin console's does.
   */
  guests: boolean;
  /** Name of the session cookie, one per app: cookies on localhost are shared across ports (PWA __Host-cp_sid). */
  sessionCookie: string;
  /** Semver of this app build, sent in CarPal-Client. */
  clientVersion: string;
  /** Backend strict mode (CARPAL_STRICT_AUTH=1): private_key_jwt, PoW on the anonymous grant up front, DPoP everywhere a token is bound. */
  strict: boolean;
  /** Enabled UI locales; the first is the default. */
  locales: readonly string[];
  /** Session lifetimes, those of the client's refresh token (backend libs/auth CLIENTS). */
  sessionIdleMs: number;
  sessionAbsoluteMs: number;
  /**
   * The registered redirect URI when it differs from <origin>/bff/oauth/callback. Dev and E2E only: the backend
   * accepts https redirect URIs only (DI-24), so an app served on http://localhost registers the https URL and the test
   * browser maps that one hop back to http (OQ-10: no local TLS).
   */
  redirectUri?: string;
}

/** The auth host's interaction cookie (40 §6.2); the only cookie the /id proxy passes to the auth host. */
export const INTERACTION_COOKIE = '__Host-cp_ia';
/**
 * Set by the /id proxy next to the interaction cookie: the interaction id and the authorize query it came from, so the
 * hosted sign-in can re-request that authorize URL when the interaction is complete (BA-12). Same lifetime (30 min).
 */
export const RESUME_COOKIE = '__Host-cp_iar';
/** Set by the hosted sign-in when "Keep me signed in" is off; read and cleared by the OAuth callback (P4.T2). */
export const KEEP_COOKIE = 'cp_keep';
/** Largest request body the BFF accepts (the backend's MAX_BODY_BYTES is 64 KiB). */
export const MAX_BODY_BYTES = 64 * 1024;
/** Access tokens are refreshed this long before they expire. */
export const REFRESH_SKEW_MS = 30_000;

export function clientHeader(clientId: string, version: string): string {
  return `${clientId}/${version} (web 1.0)`;
}

export function redirectUri(config: Pick<BffConfig, 'origin' | 'redirectUri'>): string {
  return config.redirectUri ?? `${config.origin}/bff/oauth/callback`;
}
