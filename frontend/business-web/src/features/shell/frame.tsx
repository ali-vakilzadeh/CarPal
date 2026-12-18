'use client';
// The provider shell's frame (provider plan PP2b.T2; Docs/90 §6.1, the mockup's P-DASH-01): the left navigation with
// the active business on top (switch, add a business), the top bar of the main area (notifications bell, language,
// theme, sign out) and the banners of the active business (verification, trial days left). Parts and Job log are in
// the navigation greyed out and cannot be opened (PRV-GD-11). The role only hides what the server would refuse
// (PRV-GD-03); SectionGate still guards each address. PP13: the offline banner, and a push click's ?open= (opener.tsx).
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Avatar } from '@/components/ds/avatar';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { cx } from '@/components/ds/cx';
import { Icon } from '@/components/ds/icon';
import { useOnline } from '@/features/pwa';
import { useApiQuery } from '@/lib/api/query';
import { useLogout } from '@/lib/api/session';
import { useLocale, useT } from '@/lib/i18n/client';
import { LOCALES } from '@/lib/i18n/locales';
import { THEME_CHOICES } from '@/lib/theme';
import { NotificationsBell } from './bell';
import { useActiveBusiness, useProviderContext } from './context';
import { NotificationOpener } from './opener';
import {
  SECTION_SEGMENT,
  localeSwitchHref,
  navFor,
  sectionPath,
  shellBanners,
  themeHref,
  type Business,
  type NavSection,
  type ShellBanner,
} from './model';

/** The address of the "Create a business" page (PP3 builds it; PRV-GD-07). */
export const startPath = (locale: string) => `/${locale}/provider/start`;

export function ShellFrame({ children }: { children: ReactNode }) {
  const t = useT();
  const business = useActiveBusiness();
  const [bellRequest, setBellRequest] = useState(0);
  return (
    <div className="cpw-shell">
      <NotificationOpener business={business} onNotFound={() => setBellRequest((n) => n + 1)} />
      <nav className="cpw-nav" aria-label={t('web.shell.navLabel')}>
        <BusinessSwitcher business={business} />
        <NavLinks business={business} />
      </nav>
      <div className="cpw-main-col">
        <ShellTopBar business={business} bellRequest={bellRequest} />
        <OfflineBanner />
        <SigninNotice />
        <ShellBanners business={business} />
        <main id="main" className="cpw-main" tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}

function NavLinks({ business }: { business: Business }) {
  const t = useT();
  const locale = useLocale();
  const pathname = usePathname();
  const segment = pathname.split('/')[3];
  return (
    <ul className="cpw-nav-list">
      {navFor(business.role).map((s) => (
        <li key={s.key}>
          <NavEntry
            section={s}
            locale={locale}
            current={SECTION_SEGMENT[s.key] === segment}
            label={t(`web.nav.${s.key}`)}
            soonLabel={t('web.nav.soon')}
          />
        </li>
      ))}
    </ul>
  );
}

function NavEntry({
  section,
  locale,
  current,
  label,
  soonLabel,
}: {
  section: NavSection;
  locale: string;
  current: boolean;
  label: string;
  soonLabel: string;
}) {
  if ('soon' in section && section.soon)
    return (
      <span className="cpw-nav-link is-soon" aria-disabled="true">
        <Icon name={section.icon} />
        <span className="cpw-nav-label">{label}</span>
        <span className="cpw-nav-soon">{soonLabel}</span>
      </span>
    );
  return (
    <Link
      className={cx('cpw-nav-link', current && 'is-current')}
      href={sectionPath(locale, section.key)}
      aria-current={current ? 'page' : undefined}
    >
      <Icon name={section.icon} />
      <span className="cpw-nav-label">{label}</span>
    </Link>
  );
}

/** The active business; with several businesses a list to switch, and the way to add one. */
function BusinessSwitcher({ business }: { business: Business }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const { businesses, select } = useProviderContext();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const others = (businesses ?? []).filter((b) => b.orgId !== business.orgId);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const onClick = (e: MouseEvent) => root.current && !root.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [open]);

  const role = t(`provider.business.role.${business.role}`);
  return (
    <div className="cpw-org" ref={root}>
      <button type="button" className="cpw-org-current" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((o) => !o)}>
        <Avatar name={business.name} size={40} ring={business.verification === 'verified'} />
        <span className="cpw-org-text">
          <span className="cpw-org-name">{business.name}</span>
          <span className="cpw-org-role">{others.length > 0 ? t('web.shell.roleAndSwitch', { role }) : role}</span>
        </span>
        <Icon name="down" className="cpw-org-chevron" />
      </button>
      {open ? (
        <div id={listId} className="cpw-org-panel">
          {others.length > 0 ? (
            <>
              <p className="cpw-org-panel-title">{t('provider.business.switchLabel')}</p>
              <ul className="cpw-org-list">
                {others.map((b) => (
                  <li key={b.orgId}>
                    <button
                      type="button"
                      className="cpw-org-item"
                      onClick={() => {
                        select(b.orgId);
                        setOpen(false);
                        // The other business may give this user another role: start again from its dashboard.
                        router.push(sectionPath(locale, 'dashboard'));
                      }}
                    >
                      <Avatar name={b.name} size={32} />
                      <span className="cpw-org-text">
                        <span className="cpw-org-name">{b.name}</span>
                        <span className="cpw-org-role">{t(`provider.business.role.${b.role}`)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <Link className="cpw-org-add" href={startPath(locale)} onClick={() => setOpen(false)}>
            <Icon name="plus" />
            {t('provider.business.add')}
          </Link>
        </div>
      ) : null}
    </div>
  );
}

function ShellTopBar({ business, bellRequest }: { business: Business; bellRequest: number }) {
  const t = useT();
  const locale = useLocale();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  return (
    <header className="cpw-topbar">
      <span className="cpw-wordmark">{t('web.app.name')}</span>
      <div className="cpw-topbar-end">
        <NotificationsBell business={business} openRequest={bellRequest} />
        <ul className="cpw-prefs" aria-label={t('common.language.label')}>
          {LOCALES.map((l) => (
            <li key={l}>
              <a href={localeSwitchHref(pathname, search, l)} hrefLang={l} lang={l} aria-current={l === locale ? 'true' : undefined}>
                {t(`common.language.${l}`)}
              </a>
            </li>
          ))}
        </ul>
        <ul className="cpw-prefs" aria-label={t('common.theme.label')}>
          {THEME_CHOICES.map((c) => (
            <li key={c}>
              <a href={themeHref(pathname, search, c)} title={c === 'auto' ? t('common.theme.autoHint') : undefined}>
                {t(`common.theme.${c}`)}
              </a>
            </li>
          ))}
        </ul>
        <SignOutButton variant="ghost" size="sm" />
      </div>
    </header>
  );
}

/** Sign out, then the language's start (which sends a signed-out visitor to the hosted sign-in). */
export function SignOutButton({ variant, size }: { variant: 'ghost' | 'secondary'; size?: 'sm' }) {
  const t = useT();
  const locale = useLocale();
  const logout = useLogout();
  const [leaving, setLeaving] = useState(false);
  return (
    <Button
      variant={variant}
      size={size}
      icon="logout"
      loading={leaving}
      onClick={() => {
        setLeaving(true);
        void logout({ thenGo: `/${locale}` }).catch(() => setLeaving(false));
      }}
    >
      {t('provider.menu.signOut')}
    </Button>
  );
}

// The shared BFF comes back with ?signin=<outcome> when a sign-in it started did not finish (shared/bff flow.ts back()).
// Here the person is still signed in, so it was a second step (goToStepUp) and the action did not run: say so once,
// then drop the parameter so a reload does not repeat it.
const SIGNIN_OUTCOMES = ['step_up', 'cancelled', 'failed', 'expired', 'state', 'issuer'] as const;
type SigninOutcome = (typeof SIGNIN_OUTCOMES)[number];
const isSigninOutcome = (v: unknown): v is SigninOutcome => typeof v === 'string' && (SIGNIN_OUTCOMES as readonly string[]).includes(v);

function SigninNotice() {
  const t = useT();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const outcome = params.get('signin');
  const [shown, setShown] = useState<SigninOutcome | null>(null);
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!isSigninOutcome(outcome)) return;
    const rest = new URLSearchParams(params);
    rest.delete('signin');
    const qs = rest.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ''}`, { scroll: false });
  }, [outcome, params, pathname, router]);
  if (isSigninOutcome(outcome) && shown !== outcome) {
    setShown(outcome);
    setClosed(false);
  }
  // The frame stays mounted across sections, so the person closes the notice once they have read it.
  if (!shown || closed) return null;
  const key = shown === 'step_up' || shown === 'cancelled' || shown === 'failed' ? shown : 'other';
  return (
    <div className="cpw-banners">
      <Banner tone="warn" text={t(`web.shell.signin.${key}`)}>
        <Button variant="ghost" size="sm" onClick={() => setClosed(true)}>
          {t('web.shell.signin.close')}
        </Button>
      </Banner>
    </div>
  );
}

/** Without a connection nothing loads or saves (the portal keeps no copies, PRV-GD-05): say so while it lasts. */
function OfflineBanner() {
  const t = useT();
  const online = useOnline();
  if (online) return null;
  return (
    <div className="cpw-banners" data-testid="offline-banner">
      <Banner tone="warn" icon="offline" title={t('web.shell.offline.title')} text={t('web.shell.offline.text')} />
    </div>
  );
}

function ShellBanners({ business }: { business: Business }) {
  const sub = useApiQuery('subscription.org_get', { path: { org_id: business.orgId } }, { staleTime: 10 * 60_000 });
  // The day count only needs to be right to the day: read the clock once per subscription answer.
  const [now] = useState(() => Date.now());
  const banners = shellBanners(business, sub.data, now);
  if (banners.length === 0) return null;
  return (
    <div className="cpw-banners">
      {banners.map((b) => (
        <ShellBannerView key={b.kind} banner={b} />
      ))}
    </div>
  );
}

function ShellBannerView({ banner }: { banner: ShellBanner }) {
  const t = useT();
  const locale = useLocale();
  if (banner.kind === 'trial')
    return (
      <Banner tone="plain" icon="star" title={t('web.banner.trial.title')} text={t('web.banner.trial.text', { count: banner.daysLeft })}>
        <Link className="cpw-link" href={`${sectionPath(locale, 'settings')}?t=plan`}>
          {t('web.banner.trial.plan')}
        </Link>
      </Banner>
    );
  // Documents cannot be sent again in the portal (NX-02), so a refused or lapsed verification leads to the help page.
  const stuck = banner.status === 'rejected' || banner.status === 'expired';
  return (
    <Banner
      tone={stuck ? 'warn' : 'info'}
      title={t(`web.banner.verification.${banner.status}.title`)}
      text={t(`web.banner.verification.${banner.status}.text`)}
    >
      {stuck ? (
        <Link className="cpw-link" href={sectionPath(locale, 'help')}>
          {t('web.banner.verification.ask')}
        </Link>
      ) : null}
    </Banner>
  );
}
