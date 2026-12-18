// Server-only environment of the business web app (PP1.T1; adapted from frontend/admin-console/src/server/env.ts and
// the BFF settings of pwa/src/server/env.ts). Validated on first use; nothing else reads process.env.
import 'server-only';
import { z } from 'zod';
import { LOCALES } from '@/lib/i18n/locales';

const timeZone = z.string().refine((v) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: v });
    return true;
  } catch {
    return false;
  }
}, 'must be an IANA time zone, e.g. Asia/Tehran');

/** The BFF's private key(s) for private_key_jwt, by client id; the public half is the backend's CARPAL_OAUTH_CLIENT_JWKS. */
const clientKeys = z.preprocess(
  (v) => {
    if (typeof v !== 'string' || v === '') return undefined;
    try {
      return JSON.parse(v) as unknown;
    } catch {
      return v;
    }
  },
  z
    .record(z.string(), z.looseObject({ kty: z.string(), kid: z.string().min(1), d: z.string().min(1), crv: z.string().optional() }))
    .optional(),
);

export const WEB_ENVS = ['dev', 'staging', 'prod'] as const;
export type WebEnv = (typeof WEB_ENVS)[number];
export const PORTAL_CLIENT_ID = 'cp-web-portal';

const schema = z
  .object({
    /** Which environment this app serves. */
    CARPAL_WEB_ENV: z.enum(WEB_ENVS).default('dev'),
    /** Public origin of the app (Origin checks of the BFF, redirect URI): dev http://localhost:3400, prod https://web.<DOMAIN>. */
    CARPAL_WEB_ORIGIN: z.url().default('http://localhost:3400'),
    /** Language when neither the cookie nor Accept-Language decides. */
    CARPAL_WEB_DEFAULT_LOCALE: z.enum(LOCALES).default('fa'),
    /** Time zone of dates until the browser reports its own. */
    CARPAL_WEB_DEFAULT_TIME_ZONE: timeZone.default('Asia/Tehran'),
    /** Internal base URLs of the backend hosts the BFF calls (backend lite: api :8080, auth :8082). */
    CARPAL_API_URL: z.url().default('http://127.0.0.1:8080'),
    CARPAL_AUTH_URL: z.url().default('http://127.0.0.1:8082'),
    /** Media/storage host of the signed display links (allowed by the page CSP). */
    CARPAL_STORAGE_URL: z.url().default('http://127.0.0.1:8083'),
    /** The consumer PWA (pwa.<DOMAIN>): the "CarPal Workshop on your phone" link goes to <this>/<locale>/provider. */
    CARPAL_WEB_PWA_URL: z.url().default('http://localhost:3000'),
    /**
     * The VAPID public key of the backend's web push sender (PP13.T2; base64url). Unset: no push controls are shown
     * (the sender is PRV-BR-06). Public by nature: it is sent to the browser.
     */
    CARPAL_WEB_VAPID_PUBLIC_KEY: z
      .string()
      .regex(/^[A-Za-z0-9_-]{40,120}$/)
      .optional(),
    /** Audience URL of the API host (backend CARPAL_API_AUDIENCE): the htu of DPoP proofs on API calls. */
    CARPAL_API_AUDIENCE: z.url().default('https://api.carpals.ir'),
    /** Mirrors the backend's CARPAL_STRICT_AUTH (client assertion at /oauth/token, DPoP everywhere). */
    CARPAL_STRICT_AUTH: z
      .enum(['0', '1'])
      .default('0')
      .transform((v) => v === '1'),
    /**
     * Private JWK of cp-web-portal for private_key_jwt and CarPal-Forwarded-Client: JSON {"cp-web-portal":{…kid, d…}}
     * (backend `pnpm int:env business-web` writes it for dev). Required in strict mode and outside dev. Secret: lives
     * only in this app's env file.
     */
    CARPAL_WEB_CLIENT_PRIVATE_JWKS: clientKeys,
    /**
     * The registered redirect URI when it differs from <origin>/bff/oauth/callback. Dev and E2E only: the backend
     * registers https URIs only, so an app on http://localhost:3400 registers https://localhost:3400/… and the /id
     * proxy brings the code back to http (PWA DI-24).
     */
    CARPAL_WEB_OAUTH_REDIRECT_URI: z.url().optional(),
    /**
     * Phone sign-in on /id/signin (PB-11). The PWA reads it from config.client, which this app cannot call signed out
     * (no guest token, PP1); off until the backend's SMS provider is real, as the backend's flag.
     */
    CARPAL_WEB_PHONE_SIGNIN: z
      .enum(['0', '1'])
      .default('0')
      .transform((v) => v === '1'),
    /**
     * A self-hosted map style for the location step (PP3; as the PWA's CARPAL_PWA_MAP_STYLE_URL, TE-DQ-04): its origin
     * is then admitted by the page CSP. Unset: the built-in style (plain background, the pin and the radius).
     */
    CARPAL_WEB_MAP_STYLE_URL: z.url().optional(),
    /** "Contact support" on the sign-in lock screen. */
    CARPAL_WEB_SUPPORT_EMAIL: z.email().default('support@carpals.ir'),
    /** BFF session store: lite = in-memory (one process; sessions end on restart), redis = shared. */
    CARPAL_WEB_SESSION_STORE: z.enum(['lite', 'redis']).default('lite'),
    CARPAL_WEB_REDIS_URL: z.url().optional(),
  })
  .superRefine((env, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    const dev = env.CARPAL_WEB_ENV === 'dev';
    for (const key of ['CARPAL_WEB_ORIGIN', 'CARPAL_STORAGE_URL', 'CARPAL_WEB_PWA_URL'] as const)
      if (!dev && !env[key].startsWith('https://')) issue(key, 'must be https outside dev');
    if ((env.CARPAL_STRICT_AUTH || !dev) && !env.CARPAL_WEB_CLIENT_PRIVATE_JWKS?.[PORTAL_CLIENT_ID])
      issue('CARPAL_WEB_CLIENT_PRIVATE_JWKS', `needs the private key of ${PORTAL_CLIENT_ID} in strict mode and outside dev`);
    if (!dev && !env.CARPAL_STRICT_AUTH) issue('CARPAL_STRICT_AUTH', 'must be 1 outside dev');
    if (env.CARPAL_WEB_MAP_STYLE_URL && !dev && !env.CARPAL_WEB_MAP_STYLE_URL.startsWith('https://'))
      issue('CARPAL_WEB_MAP_STYLE_URL', 'must be https outside dev');
    if (!dev && env.CARPAL_WEB_OAUTH_REDIRECT_URI) issue('CARPAL_WEB_OAUTH_REDIRECT_URI', 'dev and E2E only; must be empty outside dev');
    if (env.CARPAL_WEB_SESSION_STORE === 'redis' && !env.CARPAL_WEB_REDIS_URL)
      issue('CARPAL_WEB_REDIS_URL', 'needed with CARPAL_WEB_SESSION_STORE=redis');
  });

export type ServerEnv = z.infer<typeof schema>;

export function parseEnv(source: Record<string, string | undefined>): ServerEnv {
  // Only this schema's keys; an empty value counts as unset (env files often carry `NAME=`).
  const picked = Object.fromEntries(Object.keys(schema.shape).map((k) => [k, source[k] === '' ? undefined : source[k]]));
  const result = schema.safeParse(picked);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join('.') || '(env)'}: ${i.message}`);
    throw new Error(`Invalid business web environment:\n${lines.join('\n')}`);
  }
  return result.data;
}

let cached: ServerEnv | undefined;
export function serverEnv(): ServerEnv {
  cached ??= parseEnv(process.env);
  return cached;
}
