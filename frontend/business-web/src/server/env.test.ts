import { describe, expect, it } from 'vitest';
import { parseEnv } from './env';

const KEY = JSON.stringify({ 'cp-web-portal': { kty: 'EC', crv: 'P-256', kid: 'k1', d: 'secret', x: 'x', y: 'y' } });
const PROD = {
  CARPAL_WEB_ENV: 'prod',
  CARPAL_WEB_ORIGIN: 'https://web.carpals.ir',
  CARPAL_STRICT_AUTH: '1',
  CARPAL_WEB_CLIENT_PRIVATE_JWKS: KEY,
  CARPAL_STORAGE_URL: 'https://media.carpals.ir',
  CARPAL_WEB_PWA_URL: 'https://pwa.carpals.ir',
};

describe('server env (PP1.T1)', () => {
  it('defaults to a dev app on :3400 in Persian against backend lite', () => {
    expect(parseEnv({})).toEqual({
      CARPAL_WEB_ENV: 'dev',
      CARPAL_WEB_ORIGIN: 'http://localhost:3400',
      CARPAL_WEB_DEFAULT_LOCALE: 'fa',
      CARPAL_WEB_DEFAULT_TIME_ZONE: 'Asia/Tehran',
      CARPAL_API_URL: 'http://127.0.0.1:8080',
      CARPAL_AUTH_URL: 'http://127.0.0.1:8082',
      CARPAL_STORAGE_URL: 'http://127.0.0.1:8083',
      CARPAL_WEB_PWA_URL: 'http://localhost:3000',
      CARPAL_API_AUDIENCE: 'https://api.carpals.ir',
      CARPAL_STRICT_AUTH: false,
      CARPAL_WEB_PHONE_SIGNIN: false,
      CARPAL_WEB_SUPPORT_EMAIL: 'support@carpals.ir',
      CARPAL_WEB_SESSION_STORE: 'lite',
    });
  });

  it('refuses unknown environments, bad zones and http outside dev', () => {
    expect(() => parseEnv({ CARPAL_WEB_ENV: 'live' })).toThrow(/CARPAL_WEB_ENV/);
    expect(() => parseEnv({ CARPAL_WEB_DEFAULT_TIME_ZONE: 'Mars/Base' })).toThrow(/IANA/);
    expect(() => parseEnv({ ...PROD, CARPAL_WEB_ORIGIN: 'http://web.example' })).toThrow(/CARPAL_WEB_ORIGIN/);
    expect(() => parseEnv({ ...PROD, CARPAL_STORAGE_URL: 'http://media.example' })).toThrow(/CARPAL_STORAGE_URL/);
    expect(() => parseEnv({ ...PROD, CARPAL_WEB_PWA_URL: 'http://pwa.example' })).toThrow(/CARPAL_WEB_PWA_URL/);
    expect(parseEnv(PROD).CARPAL_WEB_ENV).toBe('prod');
  });

  it('needs the cp-web-portal private key and strict mode outside dev, and in strict mode', () => {
    expect(() => parseEnv({ ...PROD, CARPAL_WEB_CLIENT_PRIVATE_JWKS: '' })).toThrow(/CARPAL_WEB_CLIENT_PRIVATE_JWKS/);
    expect(() => parseEnv({ ...PROD, CARPAL_STRICT_AUTH: '0' })).toThrow(/CARPAL_STRICT_AUTH/);
    expect(() => parseEnv({ CARPAL_STRICT_AUTH: '1' })).toThrow(/private key of cp-web-portal/);
    expect(parseEnv({ CARPAL_STRICT_AUTH: '1', CARPAL_WEB_CLIENT_PRIVATE_JWKS: KEY }).CARPAL_WEB_CLIENT_PRIVATE_JWKS?.['cp-web-portal']?.kid).toBe('k1');
  });

  it('keeps the redirect-URI override in dev and needs a Redis URL for the redis store', () => {
    expect(() => parseEnv({ ...PROD, CARPAL_WEB_OAUTH_REDIRECT_URI: 'https://localhost:3400/bff/oauth/callback' })).toThrow(/dev and E2E only/);
    expect(parseEnv({ CARPAL_WEB_OAUTH_REDIRECT_URI: 'https://localhost:3400/bff/oauth/callback' }).CARPAL_WEB_OAUTH_REDIRECT_URI).toBe(
      'https://localhost:3400/bff/oauth/callback',
    );
    expect(() => parseEnv({ CARPAL_WEB_SESSION_STORE: 'redis' })).toThrow(/CARPAL_WEB_REDIS_URL/);
  });

  it('takes an optional map style URL, https outside dev (PP3.T3)', () => {
    expect(parseEnv({}).CARPAL_WEB_MAP_STYLE_URL).toBeUndefined();
    expect(parseEnv({ CARPAL_WEB_MAP_STYLE_URL: 'http://localhost:8090/style.json' }).CARPAL_WEB_MAP_STYLE_URL).toBe('http://localhost:8090/style.json');
    expect(() => parseEnv({ ...PROD, CARPAL_WEB_MAP_STYLE_URL: 'http://tiles.example/style.json' })).toThrow(/CARPAL_WEB_MAP_STYLE_URL/);
    expect(parseEnv({ ...PROD, CARPAL_WEB_MAP_STYLE_URL: 'https://tiles.example/style.json' }).CARPAL_WEB_MAP_STYLE_URL).toBe('https://tiles.example/style.json');
  });
});
