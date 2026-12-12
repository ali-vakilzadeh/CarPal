// 404 (PP1): unmatched URLs render inside the root layout, so they keep lang/dir. PP2 moves it into the shell's frame.
import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslator } from '@/lib/i18n/dictionary';
import { requestLocale } from '@/server/request-locale';

export async function generateMetadata(): Promise<Metadata> {
  return { title: getTranslator(await requestLocale())('web.system.notFound.metaTitle') };
}

export default async function NotFound() {
  const t = getTranslator(await requestLocale());
  return (
    <main id="main">
      <h1>{t('web.system.notFound.title')}</h1>
      <p>{t('web.system.notFound.text')}</p>
      <p>
        <Link href="/">{t('web.system.home')}</Link>
      </p>
    </main>
  );
}
