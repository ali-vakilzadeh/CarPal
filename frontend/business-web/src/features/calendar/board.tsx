'use client';
// The calendar itself (PP6.T1, P-CAL-01): a day or a week of one location, with the hours of the shop down the side.
// Each day has as many lanes as appointments may run at one time (the "two lifts" of Docs/11), booked visits in them
// with their status colour, time off as hatched bands and, in the day's heading, the capacity used of offered.
// Requests still waiting for an answer are listed beside the grid (they have no booked time yet).
import type { Appointment, Location } from '@carpal/api-contracts';
import { StateBlock, StatusChip, appointmentTone } from '@carpal/business-ui';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import { Button, buttonClass } from '@/components/ds/button';
import { Icon } from '@/components/ds/icon';
import { OPEN_STATUSES, isSafetyCritical, requestSubject, segmentOf, vehicleLine } from '@/features/requests';
import { providerMay, sectionPath, useActiveBusiness } from '@/features/shell';
import { useApiQuery } from '@/lib/api/query';
import { createFormatter } from '@/lib/format';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { dayOfWeek, hourSpan, planDay, shiftAnchor, viewDays, type CalendarMode, type DayPlan } from './model';

const requestHref = (locale: string, a: Pick<Appointment, 'id' | 'status'>) =>
  `${sectionPath(locale, 'requests')}?s=${segmentOf(a)}&r=${encodeURIComponent(a.id)}`;

export function CalendarBoard({
  location,
  mode,
  anchor,
  today,
  firstDay,
  href,
}: {
  location: Location;
  mode: CalendarMode;
  anchor: string;
  today: string;
  firstDay: number;
  href: (patch: Record<string, string | null>) => string;
}) {
  const t = useT();
  const f = useFormat();
  const { orgId, role } = useActiveBusiness();
  const tz = location.timezone;
  const days = viewDays(mode, anchor, firstDay);
  const cal = useApiQuery(
    'provider.calendar',
    { path: { org_id: orgId }, query: { from: days[0]!, to: days[days.length - 1]!, location_id: location.id } },
    { refetchOnWindowFocus: true, staleTime: 15_000 },
  );
  const data = cal.data;
  const plans = data ? days.map((d) => planDay(d, data.appointments, data.capacity, data.time_off, tz)) : [];
  const span = cal.data ? hourSpan(plans, cal.data.capacity, tz) : { from: 8, to: 18 };
  const shop = createFormatter(f.locale, t, tz);
  const mayBlock = providerMay(role, 'availability.time_off_create');
  const title =
    mode === 'day'
      ? `${t(`provider.onboarding.hours.days.${dayOfWeek(anchor)}` as MessageKey)} ${f.calendarDate(anchor, 'dateLong')}`
      : `${f.calendarDate(days[0]!, 'dateShort')} – ${f.calendarDate(days[6]!, 'dateLong')}`;

  return (
    <div className="cpw-cal-split">
      <section className="cpw-cal-main" aria-labelledby="cal-range">
        <div className="cpw-cal-toolbar">
          <div className="cpw-inline-buttons">
            <Link href={href({ d: shiftAnchor(mode, anchor, -1) })} replace className={buttonClass({ size: 'sm', variant: 'ghost' })}>
              <span className="cp-btn-label">{t(mode === 'day' ? 'web.calendar.prevDay' : 'web.calendar.prevWeek')}</span>
            </Link>
            <Link href={href({ d: null })} replace className={buttonClass({ size: 'sm', variant: 'secondary' })}>
              <span className="cp-btn-label">{t('web.calendar.today')}</span>
            </Link>
            <Link href={href({ d: shiftAnchor(mode, anchor, 1) })} replace className={buttonClass({ size: 'sm', variant: 'ghost' })}>
              <span className="cp-btn-label">{t(mode === 'day' ? 'web.calendar.nextDay' : 'web.calendar.nextWeek')}</span>
            </Link>
          </div>
          <h2 id="cal-range" className="cpw-onb-section-title cpw-cal-range">
            {title}
          </h2>
          <div className="cpw-inline-buttons">
            <nav className="cpw-req-segments cpw-cal-modes" aria-label={t('web.calendar.viewLabel')}>
              {(['day', 'week'] as const).map((m) => (
                <Link
                  key={m}
                  href={href({ view: m === 'week' ? null : m })}
                  replace
                  className="cpw-req-segment"
                  aria-current={m === mode ? 'page' : undefined}
                >
                  {t(`web.calendar.views.${m}`)}
                </Link>
              ))}
            </nav>
            {mayBlock ? (
              <Link href={href({ tab: 'timeoff', d: anchor })} className={buttonClass({ size: 'sm', variant: 'primary' })}>
                <span className="cp-btn-label">{t('web.calendar.blockTime')}</span>
              </Link>
            ) : null}
          </div>
        </div>
        {!cal.data ? (
          cal.isError ? (
            <StateBlock
              kind="error"
              title={t('web.calendar.loadError')}
              action={<Button onClick={() => void cal.refetch()}>{t('common.actions.retry')}</Button>}
            />
          ) : (
            <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.nav.calendar')} />
          )
        ) : (
          <div className="cpw-cal-scroll">
            <div
              className="cpw-cal-grid"
              data-testid="calendar-grid"
              style={{ '--cal-days': days.length, '--cal-hours': span.to - span.from } as CSSProperties}
            >
              <div className="cpw-cal-corner" aria-hidden="true" />
              {plans.map((p) => (
                <DayHead key={p.day} plan={p} today={today} mode={mode} href={href} />
              ))}
              <div className="cpw-cal-hours" aria-hidden="true">
                {Array.from({ length: span.to - span.from }, (_, i) => (
                  <span key={i} className="cpw-cal-hour">
                    {f.digits(`${String(span.from + i).padStart(2, '0')}:00`)}
                  </span>
                ))}
              </div>
              {plans.map((p) => (
                <DayColumn key={p.day} plan={p} span={span} mode={mode} shopTime={(iso) => shop.date(iso, 'time')} />
              ))}
            </div>
          </div>
        )}
        {cal.data && cal.data.appointments.length >= 500 ? <p className="cpw-caption">{t('web.calendar.truncated')}</p> : null}
      </section>
      <Waiting orgId={orgId} locationId={location.id} timeZone={tz} />
    </div>
  );
}

function DayHead({
  plan,
  today,
  mode,
  href,
}: {
  plan: DayPlan<Appointment>;
  today: string;
  mode: CalendarMode;
  href: (patch: Record<string, string | null>) => string;
}) {
  const t = useT();
  const f = useFormat();
  const name = t(`provider.onboarding.hours.days.${dayOfWeek(plan.day)}` as MessageKey);
  const offAll = plan.off.some((b) => b.start === 0 && b.end >= 24 * 60);
  const load = offAll
    ? t('web.calendar.dayOff')
    : plan.max === null
      ? t('web.calendar.closed')
      : t('web.calendar.load', { used: f.number(plan.used ?? 0), max: f.number(plan.max) });
  const label = (
    <>
      <span className="cpw-label">{name}</span>
      <span className="cpw-caption">{f.calendarDate(plan.day, 'dateShort')}</span>
    </>
  );
  return (
    <div className={`cpw-cal-dayhead${plan.day === today ? ' is-today' : ''}`} data-testid={`day-head-${plan.day}`}>
      {mode === 'week' ? (
        <Link href={href({ view: 'day', d: plan.day })} replace className="cpw-cal-daylink">
          {label}
        </Link>
      ) : (
        <span className="cpw-cal-daylink">{label}</span>
      )}
      <span className={`cpw-caption${offAll ? ' cpw-cal-offtext' : ''}`} data-testid="day-load">
        {load}
      </span>
      {mode === 'day' && plan.lanes > 1 ? (
        <span className="cpw-cal-lanes-head" aria-hidden="true">
          {Array.from({ length: plan.lanes }, (_, i) => (
            <span key={i} className="cpw-caption">
              {t('web.calendar.lane', { n: f.number(i + 1) })}
            </span>
          ))}
        </span>
      ) : null}
    </div>
  );
}

function DayColumn({
  plan,
  span,
  mode,
  shopTime,
}: {
  plan: DayPlan<Appointment>;
  span: { from: number; to: number };
  mode: CalendarMode;
  shopTime: (iso: string) => string;
}) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const total = (span.to - span.from) * 60;
  const pos = (start: number, end: number): CSSProperties => {
    const s = Math.max(start, span.from * 60);
    const e = Math.min(end, span.to * 60);
    return { insetBlockStart: `${((s - span.from * 60) / total) * 100}%`, blockSize: `${(Math.max(e - s, 0) / total) * 100}%` };
  };
  return (
    <div
      className="cpw-cal-day"
      role="group"
      aria-label={`${t(`provider.onboarding.hours.days.${dayOfWeek(plan.day)}` as MessageKey)} ${f.calendarDate(plan.day, 'dateLong')}`}
      data-testid={`day-${plan.day}`}
      data-lanes={plan.lanes}
    >
      {plan.off.map((b, i) => (
        <div key={`off-${i}`} className="cpw-cal-off" style={pos(b.start, b.end)} data-testid="time-off-band">
          <span className="cpw-caption">
            {t('web.calendar.timeOff')}
            {b.reason ? (
              <>
                {' · '}
                <bdi>{b.reason}</bdi>
              </>
            ) : null}
          </span>
        </div>
      ))}
      {plan.items.map((p) => {
        const a = p.a;
        const width = 100 / plan.lanes;
        const style: CSSProperties = { ...pos(p.start, p.end), insetInlineStart: `${p.lane * width}%`, inlineSize: `${width}%` };
        const start = a.confirmed_start_at!;
        const what = requestSubject(a);
        return (
          <Link
            key={a.id}
            href={requestHref(locale, a)}
            className={`cpw-cal-visit tone-${appointmentTone(a.status)}`}
            style={style}
            data-testid="calendar-visit"
            data-lane={p.lane}
            title={`${shopTime(start)} · ${vehicleLine(a.vehicle)} · ${what}`}
          >
            <span className="cpw-cal-visit-time">
              {shopTime(start)}
              {isSafetyCritical(a) ? <Icon name="alert" size={16} /> : null}
            </span>
            <span className="cpw-cal-visit-car">
              <bdi>{vehicleLine(a.vehicle, f.digits)}</bdi>
            </span>
            {mode === 'day' ? (
              <>
                <span className="cpw-caption">
                  <bdi>{what}</bdi>
                </span>
                <StatusChip label={t(`provider.status.${a.status}` as MessageKey)} tone={appointmentTone(a.status)} />
              </>
            ) : (
              <span className="sr-only">{t(`provider.status.${a.status}` as MessageKey)}</span>
            )}
          </Link>
        );
      })}
      {plan.items.length === 0 && plan.off.length === 0 && mode === 'day' ? (
        <p className="cpw-caption cpw-cal-empty">{t('web.calendar.noVisits')}</p>
      ) : null}
    </div>
  );
}

/** Requests waiting for the shop or the customer (group=new): no booked time yet, so beside the grid. */
function Waiting({ orgId, locationId, timeZone }: { orgId: string; locationId: string; timeZone: string }) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const q = useApiQuery(
    'provider.appointments_list',
    { path: { org_id: orgId }, query: { group: 'new', limit: 50 } },
    { staleTime: 15_000 },
  );
  const items = (q.data?.items ?? []).filter(
    (a) => OPEN_STATUSES.includes(a.status) && (!a.provider_location || a.provider_location.id === locationId),
  );
  return (
    <section className="cpw-stack-sm cpw-dash-card cpw-cal-waiting" aria-labelledby="cal-waiting">
      <h2 id="cal-waiting" className="cpw-onb-section-title">
        {t('web.calendar.waiting')}
      </h2>
      {q.isError ? (
        <p className="cpw-caption">{t('web.calendar.waitingError')}</p>
      ) : !q.data ? (
        <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.calendar.waiting')} />
      ) : items.length === 0 ? (
        <p className="cpw-caption">{t('web.calendar.noWaiting')}</p>
      ) : (
        <ul className="cpw-plain-list cpw-stack-xs" data-testid="calendar-waiting">
          {items.map((a) => {
            const at = a.proposed_start_at ?? a.time_windows[0]?.start_at ?? null;
            return (
              <li key={a.id}>
                <Link href={requestHref(locale, a)} className="cpw-cal-wait">
                  <span className="cpw-label">
                    <bdi>{vehicleLine(a.vehicle, f.digits)}</bdi>
                  </span>
                  <span className="cpw-caption">
                    {t(`provider.status.${a.status}` as MessageKey)}
                    {at ? ` · ${createFormatter(f.locale, t, timeZone).date(at, 'dateTime')}` : ''}
                  </span>
                  {isSafetyCritical(a) ? (
                    <span className="cpw-dash-safety">
                      <Icon name="alert" size={16} /> {t('provider.today.safetyMark')}
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {q.data?.next_cursor ? (
        <Link href={sectionPath(locale, 'requests')} className="cpw-link">
          {t('web.calendar.allRequests')}
        </Link>
      ) : null}
    </section>
  );
}
