'use client';
// The Workshop's own pages outside the tabs:
//   /<locale>/provider         PW-AUTH-01 (mockup 'Sign in to your workshop'): signed out, what the app does and Sign in
//                              (the hosted sign-in of the PWA, RF-01: no own code form here) with sign-up for new
//                              shops; signed in: no business → the compact onboarding; first run on this device →
//                              Set up this phone (PW-SYS-01, setup.tsx); else Today. It is the address the Web UI
//                              sign-in button opens (PP1.T6); Sign in returns here, so the same choice is made
//                              (PW8.T1). The Workshop manifest starts at Today.
//   /<locale>/provider/start   the compact onboarding (PW2, onboarding.tsx); Sign up here returns to it.
//   replies/comments           the screen that arrives in PW6: a "coming soon" state with Open in Web UI, so a
//                              notification link never lands on a 404 (photos arrived in PW7).
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { StateBlock } from '@carpal/business-ui';
import { buttonClass } from '@/components/ds/button';
import { Icon } from '@/components/ds/icon';
import { SkeletonList } from '@/components/shell/skeleton';
import { loginUrl, useSession } from '@/lib/api/session';
import { useWorkshopSignup } from '@/lib/config/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { useWorkshop } from './context';
import { workshopPath } from './model';
import { useSetupRecord } from './setup';
import { parseSetupDone } from './setup-model';
import { OpenInWebUi } from './shell';

export function WorkshopEntry() {
  const t = useT();
  const workshopSignup = useWorkshopSignup();
  const locale = useLocale();
  const router = useRouter();
  const session = useSession();
  const signedIn = session.data?.signed_in === true;
  const { businesses, error } = useWorkshop();
  const setup = useSetupRecord();

  useEffect(() => {
    if (!signedIn) return;
    // The memberships could not be read: Today's gate shows the error with Retry.
    if (error) return router.replace(workshopPath(locale, 'today'));
    if (businesses === null || setup === undefined) return;
    if (businesses.length === 0) return router.replace(workshopPath(locale, workshopSignup ? 'start' : 'today'));
    router.replace(workshopPath(locale, parseSetupDone(setup) ? 'today' : 'setup'));
  }, [signedIn, error, businesses, setup, router, locale, workshopSignup]);

  if (signedIn || session.data === undefined) return <SkeletonList count={2} label={t('provider.gate.checking')} />;
  return (
    <div className="pwa-ws-page pwa-ws-entry">
      <div className="pwa-ws-entry-mark" aria-hidden="true">
        <Icon name="wrench" size={40} />
      </div>
      <p className="pwa-text-caption m-0">{t('provider.entry.tagline')}</p>
      <h1 className="pwa-ws-title">{t('provider.entry.title')}</h1>
      <p className="m-0">{t('provider.entry.intro')}</p>
      <a href={loginUrl({ returnTo: workshopPath(locale, ''), locale })} className={buttonClass({ variant: 'primary', block: true })}>
        <span className="cp-btn-label">{t('provider.entry.signIn')}</span>
      </a>
      {workshopSignup ? (
        <p className="pwa-text-caption m-0">
          {t('provider.entry.newBusiness')}{' '}
          <a href={loginUrl({ returnTo: workshopPath(locale, 'start'), locale, screen: 'signup' })} className="pwa-link">
            {t('shell.header.signUp')}
          </a>
        </p>
      ) : null}
      <Link href={`/${locale}`} className="pwa-link">
        {t('provider.entry.personal')}
      </Link>
    </div>
  );
}

const SOON: Record<'comments', { title: MessageKey; text: MessageKey; path: string }> = {
  comments: { title: 'provider.tabs.replies', text: 'provider.soon.comments', path: 'reviews' },
};

/** A screen that arrives in a later stage: replies to comments (PW6). */
export function WorkshopSoon({ tab }: { tab: keyof typeof SOON }) {
  const t = useT();
  const s = SOON[tab];
  return (
    <div className="pwa-ws-page">
      <h1 className="pwa-ws-title">{t(s.title)}</h1>
      <StateBlock
        kind="empty"
        title={t('provider.soon.title')}
        text={t(s.text)}
        action={
          <OpenInWebUi path={s.path} className={buttonClass({ variant: 'secondary' })}>
            <span className="cp-btn-label">{t('provider.menu.openWebUi')}</span>
          </OpenInWebUi>
        }
      />
    </div>
  );
}
