// The PWA's BFF (GD-03): the shared web BFF @carpal/bff (shared/bff, provider plan PP2.T0) with the PWA's audience
// and settings. The PWA client is cp-web-consumer, with cp-ssr for server rendering; guests get a pre-session and an
// anonymous token; sessions end after 12 h idle or 7 d (GD-08). bff-runtime.ts builds the instance from the env.
import { OPERATIONS } from '@carpal/api-contracts';
import { authBrowserRoutes, createBff as createSharedBff, type Bff as SharedBff, type BffOptions } from '@carpal/bff';
import { ConsumerAllowlist } from './allowlist';

export * from '@carpal/bff';
export { ConsumerAllowlist, WORKSHOP_OPERATIONS, isConsumerRoute, isWorkshopRoute } from './allowlist';

/** Session lifetimes (GD-08): 12 h idle, 7 d absolute. */
export const DEFAULT_LIFETIMES = { sessionIdleMs: 12 * 60 * 60_000, sessionAbsoluteMs: 7 * 24 * 60 * 60_000 } as const;

/** The PWA's session cookie (the business web app has its own: cookies on localhost are shared across ports). */
export const SESSION_COOKIE = '__Host-cp_sid';

export type Bff = SharedBff<ConsumerAllowlist>;

/** The auth-host routes the /id proxy passes for the PWA. */
export const AUTH_BROWSER_ROUTES = authBrowserRoutes(OPERATIONS);

export function createBff(
  o: Omit<BffOptions<ConsumerAllowlist>, 'allowlist' | 'authRoutes'> & Partial<Pick<BffOptions<ConsumerAllowlist>, 'allowlist' | 'authRoutes'>>,
): Bff {
  return createSharedBff({ allowlist: new ConsumerAllowlist(), authRoutes: AUTH_BROWSER_ROUTES, ...o });
}
