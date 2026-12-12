// The process-wide BFF instance, configured from the PWA environment (GD-03: the BFF itself never reads env). Kept
// on globalThis so every route bundle and dev hot reloads share one session store.
import 'server-only';
import packageJson from '../../package.json';
import {
  createBff,
  DEFAULT_LIFETIMES,
  forwardedClientSigner,
  LiteSessionStore,
  noClientAuthentication,
  privateKeyJwt,
  RedisSessionStore,
  RespClient,
  SESSION_COOKIE,
  type Bff,
  type BffConfig,
  type ClientAuthentication,
  type ForwardedClientSigner,
} from './bff';
import { LOCALES, DEFAULT_LOCALE } from '@/lib/i18n/locales';
import { serverEnv, type ServerEnv } from './env';

/** The PWA's settings; cp-ssr is always configured here (server rendering, ssr/api.ts). */
export function bffConfig(): BffConfig & { ssrClientId: string } {
  const env = serverEnv();
  return {
    origin: env.CARPAL_PWA_ORIGIN.replace(/\/$/, ''),
    apiUrl: env.CARPAL_API_URL.replace(/\/$/, ''),
    authUrl: env.CARPAL_AUTH_URL.replace(/\/$/, ''),
    apiAudience: env.CARPAL_API_AUDIENCE.replace(/\/$/, ''),
    clientId: 'cp-web-consumer',
    ssrClientId: 'cp-ssr',
    guests: true,
    sessionCookie: SESSION_COOKIE,
    clientVersion: packageJson.version,
    strict: env.CARPAL_STRICT_AUTH,
    locales: [DEFAULT_LOCALE, ...LOCALES.filter((l) => l !== DEFAULT_LOCALE)],
    ...DEFAULT_LIFETIMES,
    ...(env.CARPAL_PWA_OAUTH_REDIRECT_URI ? { redirectUri: env.CARPAL_PWA_OAUTH_REDIRECT_URI } : {}),
  };
}

/** Strict mode: every client of this BFF signs its /oauth/token calls with its own key (backend GD-06 amendment 2026-11-04). */
function clientAuthentication(env: ServerEnv): ((clientId: string) => ClientAuthentication) | undefined {
  const keys = env.CARPAL_PWA_CLIENT_PRIVATE_JWKS;
  if (!env.CARPAL_STRICT_AUTH || !keys) return undefined;
  return (clientId) => {
    const key = keys[clientId];
    return key ? privateKeyJwt(key, key.crv === 'Ed25519' ? 'EdDSA' : 'ES256') : noClientAuthentication;
  };
}

/**
 * CarPal-Forwarded-Client (PB-12) signer of one client (cp-web-consumer for /api and /id, cp-ssr for server
 * rendering), with the same private_key_jwt key; none without a key (lite dev).
 */
export function forwardedClient(env: ServerEnv, clientId: string): ForwardedClientSigner | undefined {
  const key = env.CARPAL_PWA_CLIENT_PRIVATE_JWKS?.[clientId];
  if (!key) return undefined;
  return forwardedClientSigner(key, key.crv === 'Ed25519' ? 'EdDSA' : 'ES256', clientId);
}

const holder = globalThis as typeof globalThis & { __carpalBff?: Bff; __carpalSsrForwarded?: ForwardedClientSigner | null };

/** The cp-ssr signer for server rendering (created once). */
export function ssrForwardedClient(): ForwardedClientSigner | undefined {
  if (holder.__carpalSsrForwarded === undefined) holder.__carpalSsrForwarded = forwardedClient(serverEnv(), 'cp-ssr') ?? null;
  return holder.__carpalSsrForwarded ?? undefined;
}

export function bff(): Bff {
  if (!holder.__carpalBff) {
    const env = serverEnv();
    const store =
      env.CARPAL_PWA_SESSION_STORE === 'redis' ? new RedisSessionStore(new RespClient(env.CARPAL_PWA_REDIS_URL!)) : new LiteSessionStore();
    const clientAuth = clientAuthentication(env);
    const signer = forwardedClient(env, 'cp-web-consumer');
    holder.__carpalBff = createBff({
      config: bffConfig(),
      store,
      ...(clientAuth ? { clientAuth } : {}),
      ...(signer ? { forwardedClient: signer } : {}),
    });
  }
  return holder.__carpalBff;
}

/** Route-handler adapter: every method of a BFF route goes to the one handler. */
export function handleBff(request: Request): Promise<Response> {
  return bff().handle(request);
}
