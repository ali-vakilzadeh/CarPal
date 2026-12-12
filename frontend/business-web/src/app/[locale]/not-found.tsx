// 404 of a localized path (PP2b.T1): inside the root layout, so lang/dir and the theme are kept. Paths outside any
// locale are redirected by the proxy; global-not-found.tsx covers the rest.
import type { Metadata } from 'next';
import { SystemPage } from '@/components/shell/system-page';
import { getTranslator } from '@/lib/i18n/dictionary';
import { requestLocale } from '@/server/request-locale';

export async function generateMetadata(): Promise<Metadata> {
  return { title: getTranslator(await requestLocale())('web.system.notFound.metaTitle') };
}

export default async function NotFound() {
  const locale = await requestLocale();
  const t = getTranslator(locale);
  return <SystemPage locale={locale} title={t('web.system.notFound.title')} text={t('web.system.notFound.text')} homeLabel={t('web.system.home')} />;
}
