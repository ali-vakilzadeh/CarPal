// W-AUTH-01 Sign in to the business web app (provider plan PP1b.T5 and T6; as pwa/src/app/id/signin/page.tsx). The auth
// host redirects here with ?interaction_id=…&ui_locales=…; the steps run in the browser (src/features/auth). Under the
// form, "Use CarPal Workshop on your phone" (T6, PRV-OQ-10): a signed-out visitor always reaches this page (the
// provider gate sends them through /bff/login), so it is the one place the link needs to be.
import { HostedSignIn } from '@/features/auth/hosted-sign-in';
import { WorkshopPanel } from '@/features/auth/workshop-panel';
import { getTranslator } from '@/lib/i18n/dictionary';
import { LOCALES } from '@/lib/i18n/locales';
import { hostedSigninContext, signinConfig } from '@/server/hosted-signin';
import { requestLocale } from '@/server/request-locale';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function HostedSignInPage({ searchParams }: Props) {
  const [sp, locale] = await Promise.all([searchParams, requestLocale()]);
  const t = getTranslator(locale);
  const ctx = await hostedSigninContext(sp.interaction_id);
  const config = signinConfig();
  return (
    <main id="main" className="cpw-signin">
      <header className="flex items-center justify-between gap-4">
        <span className="cpw-wordmark">{t('web.app.name')}</span>
        {ctx.interactionId ? (
          // Switching the language reloads the page with the same interaction in the other language.
          <ul className="cpw-prefs" aria-label={t('common.language.label')}>
            {LOCALES.map((l) => (
              <li key={l}>
                <a
                  href={`/id/signin?${new URLSearchParams({ interaction_id: ctx.interactionId!, ui_locales: l }).toString()}`}
                  hrefLang={l}
                  lang={l}
                  aria-current={l === locale ? 'true' : undefined}
                >
                  {t(`common.language.${l}`)}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </header>
      <HostedSignIn
        interactionId={ctx.interactionId}
        resumeUrl={ctx.resumeUrl}
        restartUrl={ctx.restartUrl}
        screen={ctx.screen}
        context={ctx.context}
        config={config}
      />
      <WorkshopPanel pwaUrl={config.pwaUrl} />
    </main>
  );
}
