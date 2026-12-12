// Root layout of the hosted sign-in (/id/…, provider plan PP1b.T5; as pwa/src/app/id/layout.tsx): the shared document
// without the business shell, in the language the authorize request named (ui_locales → x-carpal-locale, set by the
// proxy), with the shared 'auth' texts. Private: no-store (security headers) and noindex.
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { getTranslator, PAGE_NAMESPACES } from '@/lib/i18n/dictionary';
import { requestLocale } from '@/server/request-locale';
import { RootDocument } from '../root-document';

export async function generateMetadata(): Promise<Metadata> {
  const t = getTranslator(await requestLocale());
  return {
    title: { default: t('web.signin.metaTitle'), template: `%s · ${t('web.app.name')}` },
    robots: { index: false, follow: false },
    referrer: 'strict-origin-when-cross-origin',
  };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default async function IdLayout({ children }: { children: ReactNode }) {
  return (
    <RootDocument locale={await requestLocale()} namespaces={[...PAGE_NAMESPACES, 'auth']}>
      {children}
    </RootDocument>
  );
}
