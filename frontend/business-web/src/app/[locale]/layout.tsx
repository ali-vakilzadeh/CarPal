// Root layout of every page (provider plan PP2b.T1; as pwa/src/app/[locale]/layout.tsx): the shared document of
// src/app/root-document.tsx. The provider shell is the provider/ segment's layout, so system pages render without it.
// The proxy redirects any page path whose first segment is not a locale, and the route handlers (/bff, /api, /id/*)
// need no layout.
import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { APPLE_ICON, THEME_COLORS, manifestPath } from '@/features/pwa/manifest';
import { getTranslator } from '@/lib/i18n/dictionary';
import { LOCALES, isLocale } from '@/lib/i18n/locales';
import { RootDocument } from '../root-document';

export type LocaleParams = Promise<{ locale: string }>;

// dynamicParams stays on: turning it off would also apply to the [...missing] catch-all and move its 404 out of this
// layout (as in the PWA).
export function generateStaticParams(): { locale: string }[] {
  return LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: { params: LocaleParams }): Promise<Metadata> {
  const { locale } = await params;
  const l = isLocale(locale) ? locale : 'fa';
  const t = getTranslator(l);
  return {
    title: { default: t('web.app.metaTitle'), template: `%s · ${t('web.app.name')}` },
    applicationName: t('web.app.name'),
    robots: { index: false, follow: false },
    referrer: 'strict-origin-when-cross-origin',
    // The portal installs as its own app (PP13.T1).
    manifest: manifestPath(l),
    icons: { apple: APPLE_ICON },
  };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: THEME_COLORS.light };

export default async function LocaleLayout({ children, params }: { children: ReactNode; params: LocaleParams }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <RootDocument locale={locale}>{children}</RootDocument>;
}
