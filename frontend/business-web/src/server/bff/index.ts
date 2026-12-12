// The business web app's BFF (GD-03): the shared web BFF @carpal/bff (shared/bff, provider plan PP2.T0) with the
// portal's audience and settings. One client, cp-web-portal, DPoP-bound (PRV-BR-10); signed-in business users only (no
// guests, no cp-ssr); sessions end after 8 h idle or 7 d. bff-runtime.ts builds the instance from the env.
import { OPERATIONS } from '@carpal/api-contracts';
import { authBrowserRoutes, createBff as createSharedBff, type Bff as SharedBff, type BffOptions } from '@carpal/bff';
import { PortalAllowlist } from './allowlist';

export * from '@carpal/bff';
export { PortalAllowlist, isConsumerRoute, isOrgRoute, isPortalRoute } from './allowlist';

/** Session lifetimes: 8 h idle (a working day at a shop or a fleet desk), 7 d absolute. */
export const DEFAULT_LIFETIMES = { sessionIdleMs: 8 * 60 * 60_000, sessionAbsoluteMs: 7 * 24 * 60 * 60_000 } as const;

/** This app's session cookie: not the PWA's __Host-cp_sid, since cookies on localhost are shared across ports. */
export const SESSION_COOKIE = '__Host-cpw_sid';

/** Redis key prefix of this app's sessions (the PWA uses cp:bff:sess:, the console cp:admin:sess:). */
export const REDIS_PREFIX = 'cp:web:sess:';

export type Bff = SharedBff<PortalAllowlist>;

/** The auth-host routes the /id proxy passes. */
export const AUTH_BROWSER_ROUTES = authBrowserRoutes(OPERATIONS);

export function createBff(
  o: Omit<BffOptions<PortalAllowlist>, 'allowlist' | 'authRoutes'> & Partial<Pick<BffOptions<PortalAllowlist>, 'allowlist' | 'authRoutes'>>,
): Bff {
  return createSharedBff({ allowlist: new PortalAllowlist(), authRoutes: AUTH_BROWSER_ROUTES, ...o });
}
