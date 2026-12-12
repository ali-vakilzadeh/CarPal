// The web app manifest (P12.T1), one per locale (/manifests/<locale>.webmanifest): names in the page language,
// start_url and scope of that locale, standalone display, colours from the design-system tokens (Metal_black
// background, the light theme's surface as the bar colour) and the icons drawn by tools/make-icons.mjs from the
// type-set logo (Docs/carpal-design-system README "Logo": "CarPal" in Atkinson Hyperlegible Next 800, White on
// Metal_black). Pure; the route src/app/manifests/[file]/route.ts serves it.
import type { Locale } from '@/lib/i18n/locales';

/** tokens.css: --Metal_black (the logo's ground) and the light/dark surfaces for the browser bar. */
export const THEME_COLORS = { brand: '#0c1136', light: '#ffffff', dark: '#0c1136' } as const;

export const MANIFEST_ICONS = [
  { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
  { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
  { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
] as const;

const NAMES: Record<Locale, { name: string; short_name: string; description: string }> = {
  en: {
    name: 'CarPal',
    short_name: 'CarPal',
    description: 'Find a trusted repair shop, keep your car’s service history and get help when something is wrong.',
  },
  fa: {
    name: 'کارپال',
    short_name: 'کارپال',
    description: 'تعمیرگاه مطمئن پیدا کنید، سابقهٔ سرویس خودرو را نگه دارید و وقتی مشکلی پیش آمد کمک بگیرید.',
  },
};

export function manifestFor(locale: Locale) {
  const n = NAMES[locale];
  return {
    id: '/',
    name: n.name,
    short_name: n.short_name,
    description: n.description,
    lang: locale,
    dir: locale === 'fa' ? 'rtl' : 'ltr',
    start_url: `/${locale}?source=pwa`,
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: THEME_COLORS.brand,
    theme_color: THEME_COLORS.light,
    categories: ['auto', 'lifestyle', 'utilities'],
    icons: MANIFEST_ICONS,
  };
}

/** CarPal Workshop icons (tools/make-icons.mjs workshop-*.png): inverted, with a "Workshop" line. */
export const WORKSHOP_ICONS = [
  { src: '/icons/workshop-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
  { src: '/icons/workshop-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
  { src: '/icons/workshop-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
] as const;

export const WORKSHOP_APPLE_ICON = '/icons/workshop-apple-touch-icon.png';

const WORKSHOP_NAMES: Record<Locale, { name: string; short_name: string; description: string }> = {
  en: {
    name: 'CarPal Workshop',
    short_name: 'Workshop',
    description: 'Answer repair requests, reply to reviews and show your work, from the workshop floor.',
  },
  fa: {
    name: 'کارپال تعمیرگاه',
    short_name: 'تعمیرگاه',
    description: 'درخواست‌های تعمیر را جواب دهید، به نظرها پاسخ دهید و کارتان را نشان دهید؛ از همان کف تعمیرگاه.',
  },
};

/** /manifests/workshop-<locale>.webmanifest, linked only from /<locale>/provider pages. */
export function workshopManifestPath(locale: Locale): string {
  return `/manifests/workshop-${locale}.webmanifest`;
}

/**
 * The CarPal Workshop manifest (provider-dev-plan PW8.T1): its own id and a scope nested in the consumer app's, so
 * it installs beside it. The scope has no trailing slash because Next serves the entry page at /<locale>/provider
 * (scope is a prefix match: /<locale>/provider and everything under it); start_url is Today.
 */
export function workshopManifestFor(locale: Locale) {
  const n = WORKSHOP_NAMES[locale];
  return {
    id: `/${locale}/provider`,
    name: n.name,
    short_name: n.short_name,
    description: n.description,
    lang: locale,
    dir: locale === 'fa' ? 'rtl' : 'ltr',
    start_url: `/${locale}/provider/today?source=pwa`,
    scope: `/${locale}/provider`,
    display: 'standalone',
    orientation: 'portrait',
    background_color: THEME_COLORS.light,
    theme_color: THEME_COLORS.light,
    categories: ['business', 'productivity'],
    icons: WORKSHOP_ICONS,
  };
}
