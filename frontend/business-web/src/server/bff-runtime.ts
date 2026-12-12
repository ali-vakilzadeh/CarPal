// The process-wide portal BFF, configured from this app's environment (GD-03: the BFF itself never reads env). Kept on
// globalThis so every route bundle and dev hot reloads share one session store. Modelled on
// pwa/src/server/bff-runtime.ts (PP1.T2): one client (cp-web-portal), no cp-ssr, no guests.
import 'server-only';
import packageJson from '../../package.json';
import { LOCALES } from '@/lib/i18n/locales';
import {
  createBff,
  DEFAULT_LIFETIMES,
  forwardedClientSigner,
  LiteSessionStore,
  privateKeyJwt,
  RedisSessionStore,
  REDIS_PREFIX,
  RespClient,
  SESSION_COOKIE,
  type Bff,
  type BffConfig,
  type ClientAuthentication,
  type ForwardedClientSigner,
} from './bff';
import { PORTAL_CLIENT_ID, serverEnv, type ServerEnv } from './env';

export function bffConfig(env: ServerEnv = serverEnv()): BffConfig {
  return {
    origin: env.CARPAL_WEB_ORIGIN.replace(/\/$/, ''),
    apiUrl: env.CARPAL_API_URL.replace(/\/$/, ''),
    authUrl: env.CARPAL_AUTH_URL.replace(/\/$/, ''),
    apiAudience: env.CARPAL_API_AUDIENCE.replace(/\/$/, ''),
    clientId: PORTAL_CLIENT_ID,
    guests: false,
    sessionCookie: SESSION_COOKIE,
    clientVersion: packageJson.version,
    strict: env.CARPAL_STRICT_AUTH,
    locales: [env.CARPAL_WEB_DEFAULT_LOCALE, ...LOCALES.filter((l) => l !== env.CARPAL_WEB_DEFAULT_LOCALE)],
    ...DEFAULT_LIFETIMES,
    ...(env.CARPAL_WEB_OAUTH_REDIRECT_URI ? { redirectUri: env.CARPAL_WEB_OAUTH_REDIRECT_URI } : {}),
  };
}

/** private_key_jwt with the cp-web-portal key when one is configured (always in strict mode and outside dev, env.ts). */
export function clientAuthentication(env: ServerEnv): ClientAuthentication | undefined {
  const key = env.CARPAL_WEB_CLIENT_PRIVATE_JWKS?.[PORTAL_CLIENT_ID];
  if (!key) return undefined;
  return privateKeyJwt(key, key.crv === 'Ed25519' ? 'EdDSA' : 'ES256');
}

/** CarPal-Forwarded-Client (PB-12) with the same cp-web-portal key; none without one (lite dev). */
export function forwardedClient(env: ServerEnv): ForwardedClientSigner | undefined {
  const key = env.CARPAL_WEB_CLIENT_PRIVATE_JWKS?.[PORTAL_CLIENT_ID];
  if (!key) return undefined;
  return forwardedClientSigner(key, key.crv === 'Ed25519' ? 'EdDSA' : 'ES256', PORTAL_CLIENT_ID);
}

const holder = globalThis as typeof globalThis & { __carpalPortalBff?: Bff };

export function bff(): Bff {
  if (!holder.__carpalPortalBff) {
    const env = serverEnv();
    const store =
      env.CARPAL_WEB_SESSION_STORE === 'redis' ? new RedisSessionStore(new RespClient(env.CARPAL_WEB_REDIS_URL!), REDIS_PREFIX) : new LiteSessionStore();
    const auth = clientAuthentication(env);
    const signer = forwardedClient(env);
    holder.__carpalPortalBff = createBff({
      config: bffConfig(env),
      store,
      ...(auth ? { clientAuth: () => auth } : {}),
      ...(signer ? { forwardedClient: signer } : {}),
    });
  }
  return holder.__carpalPortalBff;
}

/** Route-handler adapter: every method of a BFF route goes to the one handler. */
export function handleBff(request: Request): Promise<Response> {
  return bff().handle(request);
}
