// The web app manifest of the business web app (provider plan PP13.T1), one per page language
// (/manifests/<locale>.webmanifest): the portal installs on the office computer as its own app, CarPal Business.
// Names in the page language, start_url the portal of that language, scope the whole origin, standalone display,
// colours from the design-system tokens (Metal_black ground, white bar) and the icons drawn by tools/make-icons.mjs.
// Pure; the route src/app/manifests/[file]/route.ts serves it. Adapted from pwa/src/features/pwa/manifest.ts.
import type { Locale } from '@/lib/i18n/locales';

/** tokens.css: --Metal_black (the logo's ground) and the light surface for the browser bar. */
export const THEME_COLORS = { brand: '#0c1136', light: '#ffffff' } as const;

export const MANIFEST_ICONS = [
  { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
  { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
  { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
] as const;

export const APPLE_ICON = '/icons/apple-touch-icon.png';

const NAMES: Record<Locale, { name: string; short_name: string; description: string }> = {
  en: {
    name: 'CarPal Business',
    short_name: 'CarPal Business',
    description: 'Answer repair requests, reply to reviews and run your business profile on CarPal.',
  },
  fa: {
    name: 'کارپال کسب‌وکار',
    short_name: 'کارپال کسب‌وکار',
    description: 'به درخواست‌های تعمیر پاسخ دهید، جواب نظرها را بدهید و نمایهٔ کسب‌وکارتان را در کارپال اداره کنید.',
  },
};

export function manifestPath(locale: Locale): string {
  return `/manifests/${locale}.webmanifest`;
}

export function manifestFor(locale: Locale) {
  const n = NAMES[locale];
  return {
    id: '/',
    name: n.name,
    short_name: n.short_name,
    description: n.description,
    lang: locale,
    dir: locale === 'fa' ? 'rtl' : 'ltr',
    start_url: `/${locale}/provider?source=pwa`,
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: THEME_COLORS.brand,
    theme_color: THEME_COLORS.light,
    categories: ['business', 'productivity'],
    icons: MANIFEST_ICONS,
  };
}
