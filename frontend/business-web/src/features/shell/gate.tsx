'use client';
// Who gets the provider shell (provider plan PP2b.T2-T4). ProviderShell: signed out → the hosted sign-in (/bff/login,
// coming back to this page; PP1b builds the /id pages); signed in → the business context. ShellGate: while the
// businesses load, a calm line; on an error, Retry; with no provider business, "Create a business" (PP3 builds that
// page, PRV-GD-07) and Sign out (PP1b); with one or more, the frame with the active business (switching is in the frame). SectionGate:
// a role that may not open a section gets S-SHARED-07 in place of the page, the same as the server's 403 shows.
// A session that ends or expires under an open page (PP13.T3) keeps the page on screen with a notice and Sign in again,
// so text the person typed is not lost to an instant redirect; after HOLD_MS it goes to sign-in anyway, so a revoked
// session does not leave customer data on an unattended screen. Any signed-in → signed-out change seen by the open
// page counts, whatever noticed it first (an API 401 SESSION_ENDED or UNAUTHENTICATED, or the session read itself,
// e.g. the refetch when the network comes back). A sign-out leaves at once: this tab's own goes to its next page
// (useLogout's thenGo), another tab's is seen through the signed-out mark it leaves in storage (lib/prefs).
// Mounts the installable-app runtime (features/pwa) for the signed-in person.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { StateBlock } from '@carpal/business-ui';
import { Banner } from '@/components/ds/banner';
import { Button, buttonClass } from '@/components/ds/button';
import { PwaRuntime } from '@/features/pwa';
import { ApiProblem } from '@/lib/api/problem';
import { loginUrl, useSession } from '@/lib/api/session';
import { goTo } from '@/lib/browser';
import { useLocale, useT } from '@/lib/i18n/client';
import { isSignedOutMarkKey } from '@/lib/prefs';
import { ProviderContextProvider, useProviderContext } from './context';
import { ShellFrame, SignOutButton, startPath } from './frame';
import { canOpenSection, type SectionKey, NAV_SECTIONS } from './model';

/** How long a page stays on screen after its session ended (PP13.T3). */
export const HOLD_MS = 15 * 60_000;

export function ProviderShell({ children }: { children: ReactNode }) {
  const t = useT();
  const session = useSession();
  const user = session.data?.signed_in ? session.data.user : null;
  const signedOut = session.data !== undefined && !user;
  // The last person signed in under this page: their session ending holds the page instead of leaving it.
  const [kept, setKept] = useState(user);
  if (user && user.id !== kept?.id) setKept(user);
  const holding = signedOut && kept !== null;

  // A sign-out in another tab of this browser ended this tab's session too: leave at once, as that tab did.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && isSignedOutMarkKey(e.key) && e.newValue !== null) goTo(loginUrl());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    if (signedOut && !holding) goTo(loginUrl());
    if (!holding) return;
    const timer = window.setTimeout(() => goTo(loginUrl()), HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [signedOut, holding]);

  // Only a first read that failed: a failed refetch (network back, a 502 during a deploy) keeps the page it has.
  if (session.isError && session.data === undefined)
    return (
      <ShellMessage>
        <StateBlock
          kind="error"
          headingLevel={2}
          title={t('states.error.title')}
          action={<RetryButton onClick={() => void session.refetch()} />}
        />
      </ShellMessage>
    );
  const shown = user ?? (holding ? kept : null);
  if (!shown) return <ShellMessage busy>{t('provider.gate.checking')}</ShellMessage>;
  return (
    <ProviderContextProvider userId={shown.id}>
      {user ? <PwaRuntime userId={user.id} /> : <SessionEndedNotice />}
      <ShellGate>{children}</ShellGate>
    </ProviderContextProvider>
  );
}

/** The session ended under an open page: nothing more can load or save until the person signs in again. */
function SessionEndedNotice() {
  const t = useT();
  return (
    <div className="cpw-session-ended" data-testid="session-ended">
      <Banner tone="warn" icon="lock" title={t('web.shell.sessionEnded.title')} text={t('web.shell.sessionEnded.text')}>
        <Button variant="primary" size="sm" onClick={() => goTo(loginUrl())}>
          {t('web.shell.sessionEnded.signIn')}
        </Button>
      </Banner>
    </div>
  );
}

/** The frame once the businesses are known; the no-business and error states before it. */
export function ShellGate({ children }: { children: ReactNode }) {
  const t = useT();
  const locale = useLocale();
  const pathname = usePathname();
  const { businesses, active, error, retry } = useProviderContext();

  if (error)
    return (
      <ShellMessage>
        <StateBlock kind="error" headingLevel={2} title={t('provider.gate.errorTitle')} action={<RetryButton onClick={retry} />} />
      </ShellMessage>
    );
  if (!businesses) return <ShellMessage busy>{t('provider.gate.checking')}</ShellMessage>;
  // The start page works without a business (it is where one is created).
  if (!active)
    return pathname === startPath(locale) ? (
      <ShellMessage>{children}</ShellMessage>
    ) : (
      <ShellMessage>
        <StateBlock
          kind="empty"
          headingLevel={2}
          title={t('web.gate.noBusinessTitle')}
          text={t('web.gate.noBusinessText')}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link className={buttonClass({ variant: 'primary' })} href={startPath(locale)}>
                {t('web.gate.create')}
              </Link>
              <SignOutButton variant="secondary" />
            </div>
          }
        />
      </ShellMessage>
    );
  return <ShellFrame>{children}</ShellFrame>;
}

/** S-SHARED-07: the page of a section this role may not open (also what a 403 of the page's own call shows). */
export function NoAccess() {
  const t = useT();
  return <StateBlock kind="empty" headingLevel={2} title={t('states.noAccess.title')} text={t('web.gate.askOwner')} />;
}

/** True when an error of a page's call is the server refusing the role (PRV-GD-03). */
export const isRefused = (error: unknown) => error instanceof ApiProblem && error.status === 403;

export function SectionGate({ section, children }: { section: SectionKey; children: ReactNode }) {
  const { active } = useProviderContext();
  const s = NAV_SECTIONS.find((n) => n.key === section);
  if (!active || !s || !canOpenSection(active.role, s)) return <NoAccess />;
  return <>{children}</>;
}

function RetryButton({ onClick }: { onClick: () => void }) {
  const t = useT();
  return (
    <Button variant="secondary" onClick={onClick}>
      {t('common.actions.retry')}
    </Button>
  );
}

function ShellMessage({ busy, children }: { busy?: boolean; children: ReactNode }) {
  return (
    <main id="main" className="cpw-shell-message" aria-busy={busy || undefined}>
      {busy ? <p role="status">{children}</p> : children}
    </main>
  );
}
