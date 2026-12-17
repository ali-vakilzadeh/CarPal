'use client';
// Dashboard of the provider Web UI (PP5.T1, P-DASH-01). Copied in parts from pwa/src/features/provider/today.tsx
// (PW1.T5, PW4) and widened for the desk: counters for new requests (safety-critical count, oldest waiting, usual
// reply), replies waiting (reviews without a reply; review approval requests for P+) and AI suggestions waiting for a
// decision; today's appointments, safety-critical first; profile completeness and response time; the period's figures
// (P+); the first-weeks checklist. Each part loads and fails on its own, so a refused read never blanks the page, and
// staff do not ask for the P+ reads at all (PRV-GD-03: the server decides, the page only avoids asking for what it
// would refuse). Lists have no totals: a full page shows "50+". The verification and trial banners are the shell's
// (frame.tsx); the page adds only 'not on CarPal yet' for a draft business. Today's appointments open the request in
// Requests: the job page comes with PP5b (P-REQ-02 status actions and completion).
import type { Appointment } from '@carpal/api-contracts';
import { CounterTile, StateBlock, StatusChip, appointmentTone } from '@carpal/business-ui';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button, buttonClass } from '@/components/ds/button';
import { Icon } from '@/components/ds/icon';
import { Meter } from '@/components/ds/meter';
import { isSafetyCritical, oldestWaitingMinutes, segmentOf } from '@/features/requests';
import { providerMay, sectionPath, startPath, useActiveBusiness } from '@/features/shell';
import { useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey, Translate } from '@/lib/i18n/keys';
import { finishItems, floorJobs, pageCount, splitMinutes, vehicleName } from './model';

const LIMIT = 50;

function duration(t: Translate, minutes: number): string {
  const { h, m } = splitMinutes(minutes);
  if (h === 0) return t('provider.today.time.m', { m });
  if (m === 0) return t('provider.today.time.h', { h });
  return t('provider.today.time.hm', { h, m });
}

function NewRequestsTile({ orgId, responseMinutes }: { orgId: string; responseMinutes: number | null }) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const [now] = useState(() => Date.now());
  const q = useApiQuery('provider.appointments_list', { path: { org_id: orgId }, query: { group: 'new', limit: LIMIT } });
  const items = q.data?.items ?? [];
  const safety = items.filter(isSafetyCritical).length;
  const oldest = oldestWaitingMinutes(items, now);
  const caption = [
    oldest !== null ? t('provider.today.oldest', { time: duration(t, oldest) }) : null,
    responseMinutes !== null ? t('provider.today.usualReply', { time: duration(t, responseMinutes) }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <CounterTile
      label={t('provider.today.newRequests')}
      value={q.isError ? '–' : (pageCount(q.data, f.number) ?? '…')}
      alert={safety > 0 ? t('provider.today.safety', { count: safety }) : undefined}
      caption={q.isError ? t('provider.today.loadError') : caption || undefined}
      attention={items.length > 0}
      href={sectionPath(locale, 'requests')}
      linkAs={Link}
    />
  );
}

function RepliesTile({ orgId, plus }: { orgId: string; plus: boolean }) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const reviews = useApiQuery('reviews.org_list', {
    path: { org_id: orgId },
    query: { status: 'published', has_response: false, limit: LIMIT },
  });
  const approvals = useApiQuery('review_approvals.list', { path: { org_id: orgId }, query: { limit: LIMIT } }, { enabled: plus });
  const nReviews = reviews.data?.items.length ?? 0;
  const nApprovals = plus ? (approvals.data?.items.length ?? 0) : 0;
  const more = !!reviews.data?.next_cursor || (plus && !!approvals.data?.next_cursor);
  const loading = reviews.isPending || (plus && approvals.isPending);
  const failed = reviews.isError || (plus && approvals.isError);
  const parts = [
    nReviews > 0 ? t('provider.today.reviews', { count: nReviews }) : null,
    nApprovals > 0 ? t('provider.today.approvals', { count: nApprovals }) : null,
  ].filter(Boolean);
  const total = nReviews + nApprovals;
  return (
    <CounterTile
      label={t('provider.today.replies')}
      value={failed && total === 0 ? '–' : loading ? '…' : `${f.number(total)}${more ? '+' : ''}`}
      caption={failed ? t('provider.today.loadError') : parts.join(' · ') || t('provider.today.nothingWaiting')}
      attention={total > 0}
      // Only approvals waiting: open that tab, so the tile's number is what the page shows first.
      href={`${sectionPath(locale, 'reviews')}${reviews.data && nReviews === 0 && nApprovals > 0 ? '?t=approvals' : ''}`}
      linkAs={Link}
    />
  );
}

/** AI suggestions waiting for a decision (ai.suggestions_list, every member); the owner or manager decides them in Insights. */
function SuggestionsTile({ orgId, plus }: { orgId: string; plus: boolean }) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const q = useApiQuery('ai.suggestions_list', { path: { org_id: orgId }, query: { status: 'pending', limit: LIMIT } });
  const n = q.data?.items.length ?? 0;
  return (
    <CounterTile
      label={t('web.dashboard.suggestions')}
      value={q.isError ? '–' : (pageCount(q.data, f.number) ?? '…')}
      caption={
        q.isError
          ? t('provider.today.loadError')
          : n > 0
            ? t(plus ? 'web.dashboard.suggestionsWaiting' : 'web.dashboard.suggestionsStaff')
            : t('provider.today.nothingWaiting')
      }
      attention={n > 0}
      href={plus ? `${sectionPath(locale, 'insights')}?t=suggestions` : undefined}
      linkAs={Link}
    />
  );
}

/**
 * Today's appointments: the visits booked for today (group=today) and the jobs still in the workshop from earlier days
 * (group=in_progress); each opens its request.
 */
function TodaysAppointments({ orgId }: { orgId: string }) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const today = useApiQuery('provider.appointments_list', { path: { org_id: orgId }, query: { group: 'today', limit: LIMIT } });
  const floor = useApiQuery('provider.appointments_list', { path: { org_id: orgId }, query: { group: 'in_progress', limit: LIMIT } });
  const failed = today.isError || floor.isError;
  const ready = !!(today.data && floor.data);
  const jobs = useMemo(() => (today.data && floor.data ? floorJobs(today.data.items, floor.data.items) : []), [today.data, floor.data]);
  const [todayKey] = useState(() => f.date(new Date().toISOString(), 'dateShort'));
  const retry = () => {
    void today.refetch();
    void floor.refetch();
  };
  const requestHref = (a: Appointment) => `${sectionPath(locale, 'requests')}?s=${segmentOf(a)}&r=${encodeURIComponent(a.id)}`;
  return (
    <section className="cpw-stack-sm cpw-dash-card" aria-labelledby="dash-today">
      <h2 id="dash-today" className="cpw-onb-section-title">
        {t('web.dashboard.today')}
      </h2>
      {!ready ? (
        !failed ? (
          <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.dashboard.today')} />
        ) : (
          <StateBlock
            kind="error"
            title={t('provider.today.loadError')}
            headingLevel={3}
            action={<Button onClick={retry}>{t('common.actions.retry')}</Button>}
          />
        )
      ) : jobs.length === 0 ? (
        <p className="cpw-caption">{t('provider.today.noJobs')}</p>
      ) : (
        <ul className="cpw-dash-jobs" data-testid="todays-appointments">
          {jobs.map((a) => {
            const start = a.confirmed_start_at ?? a.proposed_start_at;
            const work = a.service_task?.text ?? a.service_system?.text ?? a.symptom?.text ?? null;
            const earlier = !!start && f.date(start, 'dateShort') !== todayKey;
            return (
              <li key={a.id}>
                <Link href={requestHref(a)} className="cpw-dash-job">
                  <span className="cpw-dash-job-time">{start ? f.date(start, earlier ? 'dateShort' : 'time') : '—'}</span>
                  <span className="cpw-stack-xs cpw-dash-job-body">
                    <span className="cpw-label">
                      <bdi>{vehicleName(a)}</bdi>
                    </span>
                    <span className="cpw-caption">
                      {work ? <bdi>{work}</bdi> : null}
                      {work && a.estimated_duration_minutes ? ' · ' : null}
                      {a.estimated_duration_minutes ? duration(t, a.estimated_duration_minutes) : null}
                    </span>
                    {isSafetyCritical(a) ? (
                      <span className="cpw-dash-safety">
                        <Icon name="alert" size={16} /> {t('provider.today.safetyMark')}
                      </span>
                    ) : null}
                  </span>
                  <StatusChip label={t(`provider.status.${a.status}` as MessageKey)} tone={appointmentTone(a.status)} />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Profile completeness and response time (provider.profile_get, every member) and the period's figures (P+). */
function ProfileHealth({
  orgId,
  plus,
  completeness,
  responseMinutes,
}: {
  orgId: string;
  plus: boolean;
  completeness: number;
  responseMinutes: number | null;
}) {
  const t = useT();
  const f = useFormat();
  const insights = useApiQuery('provider.insights_get', { path: { org_id: orgId }, query: {} }, { enabled: plus, staleTime: 300_000 });
  const pct = Math.max(0, Math.min(100, Math.round(completeness)));
  return (
    <section className="cpw-stack-sm cpw-dash-card" aria-labelledby="dash-health">
      <h2 id="dash-health" className="cpw-onb-section-title">
        {t('web.dashboard.health')}
      </h2>
      <div className="cpw-stack-xs">
        <span className="cpw-label">{t('web.dashboard.completeness', { percent: f.digits(pct) })}</span>
        <Meter
          value={pct}
          label={t('web.dashboard.completenessLabel')}
          valueText={t('web.dashboard.completeness', { percent: f.digits(pct) })}
        />
      </div>
      <p className="cpw-text">
        {responseMinutes !== null
          ? t('provider.today.usualReply', { time: duration(t, responseMinutes) })
          : t('web.dashboard.noResponseTime')}
      </p>
      {plus && insights.data ? (
        <dl className="cpw-dash-figures" data-testid="dashboard-figures">
          <div>
            <dt className="cpw-caption">{t('web.dashboard.profileViews')}</dt>
            <dd className="cpw-label">{f.number(insights.data.profile_views)}</dd>
          </div>
          <div>
            <dt className="cpw-caption">{t('web.dashboard.requestsReceived')}</dt>
            <dd className="cpw-label">{f.number(insights.data.requests_received)}</dd>
          </div>
          <div>
            <dt className="cpw-caption">{t('web.dashboard.directions')}</dt>
            <dd className="cpw-label">{f.number(insights.data.directions_taps)}</dd>
          </div>
        </dl>
      ) : null}
      {plus && insights.isError ? <p className="cpw-caption">{t('provider.today.loadError')}</p> : null}
    </section>
  );
}

function FinishProfile({ gaps }: { gaps: readonly string[] }) {
  const t = useT();
  const locale = useLocale();
  const items = finishItems(gaps);
  if (items.length === 0) return null;
  return (
    <section className="cpw-stack-sm cpw-dash-card" aria-labelledby="dash-finish">
      <h2 id="dash-finish" className="cpw-onb-section-title">
        {t('provider.today.finishTitle')}
      </h2>
      <p className="cpw-caption">{t('provider.today.finishText')}</p>
      <ul className="cpw-plain-list cpw-stack-xs" data-testid="finish-items">
        {items.map((i) => (
          <li key={i.gap}>
            <Link href={sectionPath(locale, i.section)} className="cpw-link">
              {t(`provider.today.finish.${i.gap}` as MessageKey)}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DashboardPage() {
  const t = useT();
  const locale = useLocale();
  const business = useActiveBusiness();
  const orgId = business.orgId;
  const plus = providerMay(business.role, 'provider.insights_get');
  const approvals = providerMay(business.role, 'review_approvals.list');
  // P* read: response time and completeness come from the profile, not from insights_get (P+), so staff see them too.
  const profile = useApiQuery('provider.profile_get', { path: { org_id: orgId } }, { staleTime: 60_000 });
  const responseMinutes = profile.data?.measured_response_time_minutes ?? null;
  return (
    <div className="cpw-stack cpw-dash">
      <h1 className="cpw-page-title">{t('web.nav.dashboard')}</h1>
      {business.orgStatus === 'draft' ? (
        <Banner tone="warn" icon="alert" title={t('provider.today.draftTitle')} text={t('provider.today.draftText')}>
          {business.role === 'provider_owner' ? (
            <div className="cpw-inline-buttons">
              <Link href={startPath(locale)} className={buttonClass({ size: 'sm', variant: 'primary' })}>
                <span className="cp-btn-label">{t('provider.today.draftAction')}</span>
              </Link>
            </div>
          ) : null}
        </Banner>
      ) : null}
      <div className="cpw-dash-counters">
        <NewRequestsTile orgId={orgId} responseMinutes={responseMinutes} />
        <RepliesTile orgId={orgId} plus={approvals} />
        <SuggestionsTile orgId={orgId} plus={plus} />
      </div>
      <div className="cpw-dash-columns">
        <TodaysAppointments orgId={orgId} />
        <div className="cpw-stack">
          {profile.data ? (
            <ProfileHealth orgId={orgId} plus={plus} completeness={profile.data.profile_completeness} responseMinutes={responseMinutes} />
          ) : profile.isError ? (
            <p className="cpw-caption">{t('provider.today.loadError')}</p>
          ) : null}
          {profile.data ? <FinishProfile gaps={profile.data.completeness_gaps} /> : null}
        </div>
      </div>
    </div>
  );
}
