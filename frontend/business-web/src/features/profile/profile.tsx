'use client';
// Business profile of the provider Web UI (provider plan PP7; Docs/90 P-PROF-01..05; Docs/11 Ch.4 "Growing and
// correcting the profile"). Tabs on one address (?tab=): the business (P-PROF-01), the location (P-PROF-02; ?loc= picks
// one when there are several), what the shop repairs (P-PROF-03), brands (P-PROF-04), past-job photos, certifications
// (PP7.T2) and the public preview with publishing (P-PROF-05, PP7.T3). The editors are the business set-up's own step
// forms (PP7.T1) in their editing mode: one "Save changes", no "finish later", and the form opens again on the saved
// data. A published profile has no second copy: a saved change is what customers see at once (provider.profile_put
// writes the public row), and the page says so. Opening hours are set in Calendar (P-CAL-02, PP6). The business check
// and its resubmission (NX-02) and the AI helpers (PRV-BR-19) are not here.
import type { Location } from '@carpal/api-contracts';
import { StateBlock } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ds/button';
import {
  BusinessStep,
  ProfilePreview,
  SetupProvider,
  SetupSteps,
  type SetupData,
  type SetupSettings,
  type StepDone,
  type WebStep,
} from '@/features/onboarding';
import { providerMay, sectionPath, useActiveBusiness } from '@/features/shell';
import { ApiProblem } from '@/lib/api/problem';
import { apiQueryKey, useApiQuery } from '@/lib/api/query';
import { useLocale, useT } from '@/lib/i18n/client';
import { CertificationsPanel } from './certifications';
import { PROFILE_TABS, isProfileTab, targetOfStep, type ProfileTab } from './model';

const LIST = { limit: 50 } as const;
const notFound = (e: unknown) => e instanceof ApiProblem && e.status === 404;

/** The address of the page with some query values changed (null removes one). */
function hrefWith(pathname: string, search: URLSearchParams, patch: Record<string, string | null>): string {
  const next = new URLSearchParams(search.toString());
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) next.delete(k);
    else next.set(k, v);
  }
  const qs = next.toString();
  return `${pathname}${qs ? `?${qs}` : ''}`;
}

/** The active locations, the primary first. */
export function activeLocations(items: readonly Location[]): Location[] {
  return items.filter((l) => l.status !== 'inactive').sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
}

export function ProfilePage({ settings }: { settings: SetupSettings }) {
  const t = useT();
  const pathname = usePathname();
  const search = useSearchParams();
  const tabParam = search.get('tab');
  const tab: ProfileTab = isProfileTab(tabParam) ? tabParam : 'business';
  const href = (patch: Record<string, string | null>) => hrefWith(pathname, search, patch);

  return (
    <SetupProvider settings={settings} editing>
      <div className="cpw-prof-page">
        <h1 className="cpw-page-title">{t('web.nav.profile')}</h1>
        <nav className="cpw-req-segments cpw-prof-tabs" aria-label={t('web.profile.tabsLabel')}>
          {PROFILE_TABS.map((k) => (
            <Link
              key={k}
              href={href({ tab: k === 'business' ? null : k, loc: null })}
              className="cpw-req-segment"
              aria-current={k === tab ? 'page' : undefined}
              data-tab={k}
              replace
            >
              {t(`web.profile.tabs.${k}`)}
            </Link>
          ))}
        </nav>
        {/* A new tab or location starts clean: no 'Changes saved' carried over from another one. */}
        <ProfileBody
          key={`${tab}:${search.get('loc') ?? ''}`}
          tab={tab}
          locParam={search.get('loc')}
          href={href}
          timeZone={settings.timeZone}
        />
      </div>
    </SetupProvider>
  );
}

function ProfileBody({
  tab,
  locParam,
  href,
  timeZone,
}: {
  tab: ProfileTab;
  locParam: string | null;
  href: (patch: Record<string, string | null>) => string;
  timeZone: string;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { orgId, role } = useActiveBusiness();
  const path = { org_id: orgId };
  const org = useApiQuery('org.get', { path });
  const profile = useApiQuery('provider.profile_get', { path }, { retry: (n, e) => !notFound(e) && n < 2 });
  const locations = useApiQuery('org.locations_list', { path, query: LIST });
  // A save opens the form again on the saved data (its lists are read again first).
  const [revision, setRevision] = useState(0);
  const [saved, setSaved] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);

  const reads = [org, locations];
  const failed = reads.some((q) => q.isError) || (profile.isError && !notFound(profile.error));
  const ready = !!org.data && !!locations.data && (profile.isSuccess || notFound(profile.error));
  if (!ready)
    return failed ? (
      <StateBlock
        kind="error"
        headingLevel={2}
        title={t('web.profile.loadError')}
        action={
          <Button
            onClick={() => {
              for (const q of [org, profile, locations]) if (q.isError) void q.refetch();
            }}
          >
            {t('common.actions.retry')}
          </Button>
        }
      />
    ) : (
      <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.nav.profile')} />
    );

  const active = activeLocations(locations.data!.items);
  const location = active.find((l) => l.id === locParam) ?? active[0] ?? null;
  const data: SetupData = { org: org.data!, profile: profile.data ?? null, location };
  const live = profile.data?.public_status === 'published';

  const done: StepDone = async (patch, o = {}) => {
    // The saved records first: if reading them again fails, the form still opens on the new version (If-Match).
    if (patch.org) queryClient.setQueryData(apiQueryKey('org.get', { path }), patch.org);
    if (patch.profile) queryClient.setQueryData(apiQueryKey('provider.profile_get', { path }), patch.profile);
    await o.after?.().catch((e: unknown) => console.warn('profile follow-up failed', e));
    // Everything this business shows is read again: names in the shell, lists of the forms, the preview.
    await queryClient.invalidateQueries();
    setRevision((r) => r + 1);
    setSaved(true);
    // The saved form remounts and its button goes: keep the focus on the message instead.
    requestAnimationFrame(() => status.current?.focus());
  };

  const goTo = (step: WebStep) => {
    const target = targetOfStep(step);
    if (!target) return;
    if ('tab' in target) router.replace(href({ tab: target.tab === 'business' ? null : target.tab, loc: null }), { scroll: false });
    else router.push(`${sectionPath(locale, 'calendar')}?tab=${target.calendar}`);
  };

  const loading = (
    <p className="cpw-text-caption" role="status">
      {t('web.onboarding.loadingStep')}
    </p>
  );
  const editKey = `${tab}:${location?.id ?? ''}:${revision}`;
  const canLocation = providerMay(role, 'org.location_update');

  return (
    <div className="cpw-onb-form">
      {tab !== 'preview' && tab !== 'certifications' ? (
        <p className="cpw-text-caption m-0" data-testid="live-note">
          {t(live ? 'web.profile.liveNote' : 'web.profile.draftNote')}
        </p>
      ) : null}
      {/* Always mounted (empty until a save), so screen readers announce the message when it fills. */}
      <p ref={status} className="cpw-prof-saved cpw-prof-status m-0" role="status" tabIndex={-1}>
        {saved ? t(live ? 'web.profile.savedLive' : 'web.profile.saved') : null}
      </p>
      {tab === 'business' ? (
        <Frozen key={editKey} data={data}>
          {(d) => <BusinessStep data={d} onDone={done} />}
        </Frozen>
      ) : null}
      {tab === 'location' ? (
        canLocation ? (
          <>
            {active.length > 1 ? (
              <nav className="cpw-chips" aria-label={t('web.profile.locations')}>
                {active.map((l) => (
                  <Link
                    key={l.id}
                    href={href({ loc: l.id })}
                    replace
                    className="cp-chip"
                    aria-current={l.id === location?.id ? 'true' : undefined}
                  >
                    <bdi>{l.name || [l.address_line_1, l.city].filter(Boolean).join(', ')}</bdi>
                  </Link>
                ))}
              </nav>
            ) : null}
            <p className="cpw-text-caption m-0">
              {t('web.profile.hoursElsewhere')}{' '}
              <Link href={`${sectionPath(locale, 'calendar')}?tab=hours`} className="cpw-link">
                {t('web.profile.hoursLink')}
              </Link>
            </p>
            <Suspense fallback={loading}>
              <Frozen key={editKey} data={data}>
                {(d) => <SetupSteps.location orgId={orgId} data={d} onDone={done} />}
              </Frozen>
            </Suspense>
          </>
        ) : (
          <p className="m-0">{t('web.profile.locationAsk')}</p>
        )
      ) : null}
      {tab === 'services' || tab === 'brands' || tab === 'photos' ? (
        <Suspense fallback={loading}>
          <Frozen key={editKey} data={data}>
            {(d) =>
              tab === 'services' ? (
                <SetupSteps.services orgId={orgId} data={d} onDone={done} />
              ) : tab === 'brands' ? (
                <SetupSteps.brands orgId={orgId} data={d} onDone={done} />
              ) : (
                <SetupSteps.portfolio orgId={orgId} data={d} onDone={done} />
              )
            }
          </Frozen>
        </Suspense>
      ) : null}
      {tab === 'certifications' ? (
        <CertificationsPanel orgId={orgId} canEdit={providerMay(role, 'provider.certification_create')} timeZone={timeZone} />
      ) : null}
      {tab === 'preview' ? (
        <Suspense fallback={loading}>
          <ProfilePreview orgId={orgId} data={data} onGoTo={goTo} canPublish={providerMay(role, 'provider.publish')} />
        </Suspense>
      ) : null}
    </div>
  );
}

/**
 * Holds the data a form opened with. The forms set their values once, so a background refetch must
 * not give them a newer record version (If-Match) under the old values: that would overwrite another
 * manager's change. A save remounts this (its key) on the data read again.
 */
function Frozen({ data, children }: { data: SetupData; children: (data: SetupData) => ReactNode }) {
  const [held] = useState(data);
  return children(held);
}
