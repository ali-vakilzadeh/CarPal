// Runs before routing on page paths (see config.matcher), copied from the admin console's src/proxy.ts (itself from
// pwa/src/proxy.ts). PP1 keeps it minimal; PP1b.T4 reviews the headers against SEC-WEB-4 and PP2 adds the theme.
//   - security headers on every page: a per-request CSP nonce (Next.js reads it from the request's
//     Content-Security-Policy header and puts it on its scripts), Trusted Types, no framing, no-store, noindex;
//   - the UI language (no locale segment): cpw_locale cookie, else Accept-Language, else the deployment default;
//     passed to server components as the x-carpal-locale request header;
//   - ?lang=fa|en stores the choice in the cookie and redirects to the same page without the parameter (works
//     without JavaScript);
//   - the sign-in pages (/id/…) speak the language the authorize request named (ui_locales), as the PWA's do;
//   - the page's path and query go to server components as x-carpal-path (the sign-in return path).
import { NextResponse, type NextRequest } from 'next/server';
import { LOCALE_COOKIE, LOCALE_HEADER, PATH_HEADER, isLocale, negotiateLocale } from './lib/i18n/locales';
import { serverEnv } from './server/env';
import { createNonce, originsOf, pageSecurityHeaders } from './server/security-headers';

const ONE_YEAR_S = 60 * 60 * 24 * 365;

function secure(response: NextResponse, headers: Record<string, string>): NextResponse {
  for (const [k, v] of Object.entries(headers)) response.headers.set(k, v);
  return response;
}

export function proxy(request: NextRequest): NextResponse {
  const env = serverEnv();
  const url = request.nextUrl;
  const isSecure = url.protocol === 'https:';
  const nonce = createNonce();
  const https = env.CARPAL_WEB_ORIGIN.startsWith('https://');
  const headers = pageSecurityHeaders({
    nonce,
    dev: process.env.NODE_ENV === 'development',
    https,
    // Signed display copies (workshop photos, documents) come from the storage host.
    mediaOrigins: originsOf(env.CARPAL_STORAGE_URL),
    // Outside dev every page opens over https only; env.ts refuses an http origin there and HSTS keeps browsers on it.
    hsts: https && env.CARPAL_WEB_ENV !== 'dev',
  });

  const lang = url.searchParams.get('lang');
  if (lang !== null) {
    const target = url.clone();
    target.searchParams.delete('lang');
    const response = NextResponse.redirect(target, 303);
    if (isLocale(lang)) {
      response.cookies.set(LOCALE_COOKIE, lang, { path: '/', sameSite: 'lax', secure: isSecure, maxAge: ONE_YEAR_S });
    }
    return secure(response, headers);
  }

  const uiLocales = url.pathname.startsWith('/id/') ? url.searchParams.get('ui_locales') : null;
  const locale = isLocale(uiLocales)
    ? uiLocales
    : negotiateLocale(request.headers.get('accept-language'), request.cookies.get(LOCALE_COOKIE)?.value, env.CARPAL_WEB_DEFAULT_LOCALE);
  // The request carries the CSP too: Next.js takes the nonce from it while rendering (Next.js CSP guide).
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('content-security-policy', headers['content-security-policy']!);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set(LOCALE_HEADER, locale);
  requestHeaders.set(PATH_HEADER, `${url.pathname}${url.search}`);
  return secure(NextResponse.next({ request: { headers: requestHeaders } }), headers);
}

export const config = {
  // Page paths only: not the BFF and API routes (/bff, /api) or the proxied auth-host endpoints (/id/oauth, /id/v1,
  // /id/.well-known), which set their own headers (@carpal/bff, shared/bff/src/http.ts); not Next.js internals or any file with an
  // extension.
  matcher: ['/((?!(?:api|bff)(?:/|$)|id/(?:oauth|v1|\\.well-known)(?:/|$)|_next/|.*\\.[A-Za-z0-9]+$).*)'],
};
