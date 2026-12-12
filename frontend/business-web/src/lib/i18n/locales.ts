// UI locales of the business web app (copied from frontend/admin-console/src/lib/i18n/locales.ts, PP1.T1): EN and FA
// with full RTL. Pages carry the locale as their first path segment (/<locale>/provider/..., PP2b.T1, PRV-GD-01, as
// the PWA's "Open in Web UI" links build them); a path without it is redirected by the proxy using the cpw_locale
// cookie, else Accept-Language, else the deployment default (fa). The cookie name differs from the PWA's cp_locale and
// the console's cpa_locale because cookies on localhost are shared across ports in development.
export const LOCALES = ['fa', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'fa';
export const LOCALE_COOKIE = 'cpw_locale';
/** Request header the proxy sets with the negotiated locale for server components. */
export const LOCALE_HEADER = 'x-carpal-locale';
/** Request header the proxy sets with the page's path and query (the sign-in return path). */
export const PATH_HEADER = 'x-carpal-path';

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

export function directionOf(locale: Locale): 'rtl' | 'ltr' {
  return locale === 'fa' ? 'rtl' : 'ltr';
}

/** Picks the UI locale: the remembered cookie, else the best Accept-Language match, else the fallback. */
export function negotiateLocale(
  acceptLanguage: string | null | undefined,
  cookie?: string | null,
  fallback: Locale = DEFAULT_LOCALE,
): Locale {
  if (isLocale(cookie)) return cookie;
  const ranked = (acceptLanguage ?? '')
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      const quality = q ? Number(q.slice(2)) : 1;
      return { lang: tag.toLowerCase().split('-')[0] ?? '', quality: Number.isFinite(quality) ? quality : 0, index };
    })
    .filter((x) => x.lang && x.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);
  return ranked.map((x) => x.lang).find(isLocale) ?? fallback;
}
