// Runs before routing on page paths (see config.matcher), copied from the admin console's src/proxy.ts (itself from
// pwa/src/proxy.ts). PP1b.T4 reviews the headers against SEC-WEB-4.
//   - security headers on every page: a per-request CSP nonce (Next.js reads it from the request's
//     Content-Security-Policy header and puts it on its scripts), Trusted Types, no framing, no-store, noindex;
//   - locale routing (PP2b.T1, as in the PWA; PRV-GD-01 web.<DOMAIN>/<locale>/provider/...): a page path without a
//     locale prefix is redirected to /<locale>/<path> (cpw_locale cookie, else Accept-Language, else the deployment
//     default); a localized page stores its locale in the cookie and passes it to server components as the
//     x-carpal-locale request header;
//   - ?theme=light|sun|dark|auto stores the theme choice in the cpw_theme cookie and redirects to the same page
//     without the parameter (works without JavaScript);
//   - the sign-in pages (/id/…) have no locale segment and speak the language the authorize request named
//     (ui_locales), as the PWA's do;
//   - the page's path and query go to server components as x-carpal-path (the sign-in return path).
import { NextResponse, type NextRequest } from 'next/server';
import { LOCALE_COOKIE, LOCALE_HEADER, PATH_HEADER, isLocale, negotiateLocale, type Locale } from './lib/i18n/locales';
import { ONE_YEAR_S, THEME_COOKIE, isTheme } from './lib/theme';
import { serverEnv } from './server/env';
import { mapTileOrigins } from './server/map-config';
import { createNonce, originsOf, pageSecurityHeaders } from './server/security-headers';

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
    // A configured map style and its tiles (PP3); none by default.
    tileOrigins: mapTileOrigins(env),
    // Outside dev every page opens over https only; env.ts refuses an http origin there and HSTS keeps browsers on it.
    hsts: https && env.CARPAL_WEB_ENV !== 'dev',
  });
  const first = url.pathname.split('/')[1] ?? '';
  const remembered = request.cookies.get(LOCALE_COOKIE)?.value;

  const theme = url.searchParams.get('theme');
  if (theme !== null) {
    const target = url.clone();
    target.searchParams.delete('theme');
    const response = NextResponse.redirect(target, 303);
    const cookie = { path: '/', sameSite: 'lax' as const, secure: isSecure, maxAge: ONE_YEAR_S };
    if (isTheme(theme)) response.cookies.set(THEME_COOKIE, theme, cookie);
    else if (theme === 'auto') response.cookies.set(THEME_COOKIE, '', { ...cookie, maxAge: 0 });
    return secure(response, headers);
  }

  let locale: Locale;
  if (first === 'id') {
    const uiLocales = url.searchParams.get('ui_locales')?.split(' ')[0];
    locale = isLocale(uiLocales) ? uiLocales : negotiateLocale(request.headers.get('accept-language'), remembered, env.CARPAL_WEB_DEFAULT_LOCALE);
  } else if (isLocale(first)) {
    locale = first;
  } else {
    const target = url.clone();
    const negotiated = negotiateLocale(request.headers.get('accept-language'), remembered, env.CARPAL_WEB_DEFAULT_LOCALE);
    target.pathname = `/${negotiated}${url.pathname === '/' ? '' : url.pathname}`;
    const response = NextResponse.redirect(target, 307);
    response.headers.set('Vary', 'Accept-Language, Cookie');
    return secure(response, headers);
  }

  // The request carries the CSP too: Next.js takes the nonce from it while rendering (Next.js CSP guide).
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('content-security-policy', headers['content-security-policy']!);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set(LOCALE_HEADER, locale);
  requestHeaders.set(PATH_HEADER, `${url.pathname}${url.search}`);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  if (first !== 'id' && remembered !== locale) {
    response.cookies.set(LOCALE_COOKIE, locale, { path: '/', sameSite: 'lax', secure: isSecure, maxAge: ONE_YEAR_S });
  }
  return secure(response, headers);
}

export const config = {
  // Page paths only: not the BFF and API routes (/bff, /api) or the proxied auth-host endpoints (/id/oauth, /id/v1,
  // /id/.well-known), which set their own headers (@carpal/bff, shared/bff/src/http.ts); not Next.js internals, the
  // design-system files (/ds) or any file with an extension.
  matcher: ['/((?!(?:api|bff)(?:/|$)|id/(?:oauth|v1|\\.well-known)(?:/|$)|_next/|ds/|.*\\.[A-Za-z0-9]+$).*)'],
};
