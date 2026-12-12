// 404 for URLs that match no route at all (experimental.globalNotFound; as pwa/src/app/global-not-found.tsx). The root
// layout lives under the dynamic [locale] segment, so this page renders its own document: language and direction from
// the proxy's x-carpal-locale header, the theme from the cookie, and the design-system styles. No client providers.
import type { Metadata } from 'next';
import { SystemPage } from '@/components/shell/system-page';
import { DS_STYLESHEETS } from '@/lib/design-system';
import { getTranslator } from '@/lib/i18n/dictionary';
import { directionOf } from '@/lib/i18n/locales';
import { requestLocale, requestTheme } from '@/server/request-locale';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = getTranslator(await requestLocale());
  return { title: `${t('web.system.notFound.metaTitle')} · ${t('web.app.name')}`, robots: { index: false } };
}

export default async function GlobalNotFound() {
  const [locale, theme] = await Promise.all([requestLocale(), requestTheme()]);
  const t = getTranslator(locale);
  return (
    <html lang={locale} dir={directionOf(locale)} data-theme={theme.theme}>
      <head>
        {DS_STYLESHEETS.map((href) => (
          <link key={href} rel="stylesheet" href={href} precedence="design-system" />
        ))}
      </head>
      <body className="cpw-body">
        <SystemPage locale={locale} title={t('web.system.notFound.title')} text={t('web.system.notFound.text')} homeLabel={t('web.system.home')} />
      </body>
    </html>
  );
}
