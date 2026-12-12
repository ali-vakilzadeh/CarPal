// The <html> document of every localized page (provider plan PP2b.T1, as pwa/src/app/root-document.tsx): lang/dir from
// the [locale] segment, data-theme from the cpw_theme cookie (the pre-paint boot script resolves "automatic"), the
// design-system styles, the preload of the current language's font and the client providers. The root layout lives
// under [locale], so a language switch changes the root layout's params and re-renders <html lang dir> (a soft
// navigation would keep a header-driven root layout). The hosted sign-in (/id) has its own root layout on the same
// document. Not a route file (colocated in app/).
import { preload } from 'react-dom';
import type { ReactNode } from 'react';
import { AppProviders } from '@/components/shell/providers';
import { ThemeBootScript } from '@/components/shell/theme-boot-script';
import { DS_FONT_BY_LOCALE, DS_STYLESHEETS } from '@/lib/design-system';
import { getTranslator, pickNamespaces, BUNDLED, PAGE_NAMESPACES, type Namespace } from '@/lib/i18n/dictionary';
import { directionOf, type Locale } from '@/lib/i18n/locales';
import { serverEnv } from '@/server/env';
import { requestNonce, requestTheme } from '@/server/request-locale';
import './globals.css';

export async function RootDocument({
  locale,
  namespaces = PAGE_NAMESPACES,
  children,
}: {
  locale: Locale;
  /** The dictionary namespaces sent to the browser (the hosted sign-in adds 'auth'). */
  namespaces?: readonly Namespace[];
  children: ReactNode;
}) {
  const [theme, nonce] = await Promise.all([requestTheme(), requestNonce()]);
  const t = getTranslator(locale);
  preload(DS_FONT_BY_LOCALE[locale], { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' });

  return (
    <html lang={locale} dir={directionOf(locale)} data-theme={theme.theme} data-theme-choice={theme.choice} suppressHydrationWarning>
      <head>
        {DS_STYLESHEETS.map((href) => (
          <link key={href} rel="stylesheet" href={href} precedence="design-system" />
        ))}
        <ThemeBootScript nonce={nonce} />
      </head>
      <body className="cpw-body">
        <a href="#main" className="cp-btn cp-btn-secondary sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4">
          {t('common.skipToContent')}
        </a>
        <AppProviders locale={locale} resources={pickNamespaces(BUNDLED[locale], namespaces)} timeZone={serverEnv().CARPAL_WEB_DEFAULT_TIME_ZONE}>
          {children}
        </AppProviders>
      </body>
    </html>
  );
}
