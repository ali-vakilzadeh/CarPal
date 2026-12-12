// Root layout of every page (PP1). No locale segment: lang/dir come from the proxy's negotiated locale. PP1 has no
// shell or design system yet (PP2 adds both, with the theme); the BFF session is never exposed to the page here.
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { getTranslator } from '@/lib/i18n/dictionary';
import { directionOf } from '@/lib/i18n/locales';
import { requestLocale } from '@/server/request-locale';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = getTranslator(await requestLocale());
  return {
    title: { default: t('web.app.metaTitle'), template: `%s · ${t('web.app.name')}` },
    applicationName: t('web.app.name'),
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await requestLocale();
  return (
    <html lang={locale} dir={directionOf(locale)}>
      <body>{children}</body>
    </html>
  );
}
