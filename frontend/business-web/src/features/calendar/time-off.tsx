'use client';
// Time off of the calendar (PP6.T3; Docs/11 Ch.4: "He blocks the first week of the new year. Requests for those days
// are not offered."). Whole days at the shop, for this location or every location of the business, with an optional
// reason; the customer side then offers no slot on those days (public.availability leaves time off out). Visits
// already booked on those days stay booked (availability.time_off_create lists them): the page names each one, linked
// to its request, so the shop can call the customer or cancel. The list shows time off still to come; cancelling one
// opens the days again. Staff see the list only (P+ writes).
import type { Location, TimeOff } from '@carpal/api-contracts';
import { StateBlock } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { TextField } from '@/components/ds/text-field';
import { segmentOf, vehicleLine } from '@/features/requests';
import { providerMay, sectionPath, useActiveBusiness } from '@/features/shell';
import { ApiProblem } from '@/lib/api/problem';
import { apiQueryKey, useApiClient, useApiQuery } from '@/lib/api/query';
import { uuidv7 } from '@/lib/api/uuid';
import { createFormatter } from '@/lib/format';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { MAX_OFF_DAYS, MAX_REASON, offDays, timeOffWrite, upcomingTimeOff, wholeDays, type TimeOffError } from './model';

/** Conflicts named one by one; more are counted. */
const SHOWN_CONFLICTS = 10;

export function TimeOffPanel({
  location,
  locations,
  today,
  from,
}: {
  location: Location;
  locations: readonly Location[];
  today: string;
  /** A day to start the form with (the calendar's Block time). */
  from: string | null;
}) {
  const t = useT();
  const { orgId, role } = useActiveBusiness();
  const may = providerMay(role, 'availability.time_off_create');
  const [conflicts, setConflicts] = useState<string[] | null>(null);
  return (
    <div className="cpw-cal-off-page">
      <p className="cpw-text-body m-0">{t('web.calendar.off.intro')}</p>
      {may ? (
        <TimeOffForm location={location} locations={locations} today={today} from={from ?? today} onCreated={setConflicts} />
      ) : (
        <Banner tone="info" icon="info" text={t('web.calendar.off.readOnly')} />
      )}
      {conflicts && conflicts.length > 0 ? <Conflicts orgId={orgId} ids={conflicts} /> : null}
      <TimeOffList location={location} locations={locations} may={may} />
    </div>
  );
}

const ERROR_KEY: Record<TimeOffError, MessageKey> = {
  from: 'web.calendar.off.errors.from',
  to: 'web.calendar.off.errors.to',
  order: 'web.calendar.off.errors.order',
  past: 'web.calendar.off.errors.past',
  long: 'web.calendar.off.errors.long',
  reason: 'web.calendar.off.errors.reason',
};

function TimeOffForm({
  location,
  locations,
  today,
  from: start,
  onCreated,
}: {
  location: Location;
  locations: readonly Location[];
  today: string;
  from: string;
  onCreated: (conflicts: string[]) => void;
}) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { orgId } = useActiveBusiness();
  const [from, setFrom] = useState(start < today ? today : start);
  const [to, setTo] = useState('');
  const [everywhere, setEverywhere] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<TimeOffError | null>(null);
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setFailed(false);
    setDone(null);
    const w = timeOffWrite({ from, to, locationId: everywhere ? null : location.id, reason }, location.timezone, today);
    if ('error' in w) {
      setError(w.error);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const r = await api.api('availability.time_off_create', { path: { org_id: orgId }, body: w.body, idempotencyKey: uuidv7() });
      const days = offDays(r.time_off, location.timezone);
      setDone(
        days.from === days.to
          ? t('web.calendar.off.createdOne', { day: f.calendarDate(days.from, 'dateLong') })
          : t('web.calendar.off.createdMany', { from: f.calendarDate(days.from, 'dateLong'), to: f.calendarDate(days.to, 'dateLong') }),
      );
      onCreated(r.conflicting_appointment_ids);
      setTo('');
      setReason('');
      await Promise.all(
        (['availability.time_off_list', 'provider.calendar'] as const).map((op) =>
          queryClient.invalidateQueries({ queryKey: apiQueryKey(op) }),
        ),
      );
    } catch (err) {
      console.warn('time off not saved', err);
      if (err instanceof ApiProblem && err.code === 'VALIDATION_FAILED') setError('order');
      else setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  const dateError = error && error !== 'reason' ? t(ERROR_KEY[error], { max: f.number(MAX_OFF_DAYS) }) : undefined;
  return (
    <form
      className="cpw-dash-card cpw-stack-sm cpw-cal-off-form"
      noValidate
      aria-labelledby="off-form-title"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 id="off-form-title" className="cpw-onb-section-title">
        {t('web.calendar.off.add')}
      </h2>
      <div className="cpw-cal-off-dates">
        <TextField
          type="date"
          label={t('web.calendar.off.from')}
          value={from}
          min={today}
          onChange={(e) => setFrom(e.target.value)}
          error={error === 'from' || error === 'past' ? dateError : undefined}
        />
        <TextField
          type="date"
          label={t('web.calendar.off.to')}
          hint={t('web.calendar.off.toHint')}
          value={to}
          min={from || today}
          onChange={(e) => setTo(e.target.value)}
          error={error === 'to' || error === 'order' || error === 'long' ? dateError : undefined}
        />
      </div>
      {locations.length > 1 ? (
        <fieldset className="cpw-fieldset">
          <legend className="cp-field-label">{t('web.calendar.off.where')}</legend>
          <label className="cpw-cal-radio">
            <input type="radio" name="off-where" checked={!everywhere} onChange={() => setEverywhere(false)} />
            <bdi>{location.name ?? location.address_line_1}</bdi>
          </label>
          <label className="cpw-cal-radio">
            <input type="radio" name="off-where" checked={everywhere} onChange={() => setEverywhere(true)} />
            {t('web.calendar.off.everywhere')}
          </label>
        </fieldset>
      ) : null}
      <TextField
        label={t('web.calendar.off.reason')}
        hint={t('web.calendar.off.reasonHint')}
        value={reason}
        maxLength={MAX_REASON}
        onChange={(e) => setReason(e.target.value)}
        error={error === 'reason' ? t(ERROR_KEY.reason, { max: f.number(MAX_REASON) }) : undefined}
      />
      {failed ? (
        <p className="cpw-error-text m-0" role="alert">
          {t('web.calendar.off.saveFailed')}
        </p>
      ) : null}
      {done ? (
        <p className="cpw-text-caption m-0" role="status">
          {done}
        </p>
      ) : null}
      <div className="cpw-inline-buttons">
        <Button type="submit" variant="primary" loading={saving}>
          {t('web.calendar.off.save')}
        </Button>
      </div>
    </form>
  );
}

/** Visits already booked in the new time off: each linked to its request, where the shop calls or cancels. */
function Conflicts({ orgId, ids }: { orgId: string; ids: readonly string[] }) {
  const t = useT();
  const f = useFormat();
  const shown = ids.slice(0, SHOWN_CONFLICTS);
  return (
    <Banner
      tone="warn"
      icon="alert"
      title={t('web.calendar.off.conflictsTitle', { count: ids.length })}
      text={t('web.calendar.off.conflictsText')}
    >
      <ul className="cpw-plain-list cpw-stack-xs" data-testid="time-off-conflicts">
        {shown.map((id) => (
          <li key={id}>
            <ConflictLink orgId={orgId} id={id} />
          </li>
        ))}
      </ul>
      {ids.length > shown.length ? (
        <p className="cpw-caption m-0">
          {t('web.calendar.off.conflictsMore', { count: ids.length - shown.length, n: f.number(ids.length - shown.length) })}
        </p>
      ) : null}
    </Banner>
  );
}

function ConflictLink({ orgId, id }: { orgId: string; id: string }) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const q = useApiQuery('provider.appointments_get', { path: { org_id: orgId, appointment_id: id } });
  const a = q.data;
  const href = `${sectionPath(locale, 'requests')}?s=${a ? segmentOf(a) : 'upcoming'}&r=${encodeURIComponent(id)}`;
  const tz = a?.provider_location?.timezone ?? f.timeZone;
  return (
    <Link href={href} className="cpw-link">
      {a ? (
        <>
          <bdi>{vehicleLine(a.vehicle, f.digits)}</bdi>
          {a.confirmed_start_at ? ` · ${createFormatter(f.locale, t, tz).date(a.confirmed_start_at, 'dateTime')}` : ''}
        </>
      ) : (
        t('web.calendar.off.conflictOpen')
      )}
    </Link>
  );
}

function TimeOffList({ location, locations, may }: { location: Location; locations: readonly Location[]; may: boolean }) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { orgId } = useActiveBusiness();
  const [now] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // The UTC day before today (time_off_list cuts its days in UTC): what runs today at the shop is never left out.
  const since = new Date(now - 86_400_000).toISOString().slice(0, 10);
  const q = useApiQuery('availability.time_off_list', { path: { org_id: orgId }, query: { from: since, limit: 50 } });
  const rows = upcomingTimeOff(q.data?.items ?? [], now).filter((r) => !r.location_id || r.location_id === location.id);
  const tz = location.timezone;
  const shop = createFormatter(f.locale, t, tz);
  const placeOf = (r: TimeOff) =>
    !r.location_id ? (locations.length > 1 ? t('web.calendar.off.everywhere') : null) : (location.name ?? location.address_line_1);

  const cancel = async (id: string) => {
    setBusy(id);
    setFailed(false);
    try {
      await api.api('availability.time_off_cancel', { path: { org_id: orgId, time_off_id: id } });
      await Promise.all(
        (['availability.time_off_list', 'provider.calendar'] as const).map((op) =>
          queryClient.invalidateQueries({ queryKey: apiQueryKey(op) }),
        ),
      );
    } catch (err) {
      console.warn('time off not cancelled', err);
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="cpw-stack-sm" aria-labelledby="off-list-title">
      <h2 id="off-list-title" className="cpw-onb-section-title">
        {t('web.calendar.off.listTitle')}
      </h2>
      {!q.data ? (
        q.isError ? (
          <StateBlock
            kind="error"
            headingLevel={3}
            title={t('web.calendar.off.loadError')}
            action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
          />
        ) : (
          <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.calendar.off.listTitle')} />
        )
      ) : rows.length === 0 ? (
        <p className="cpw-caption">{t('web.calendar.off.none')}</p>
      ) : (
        <ul className="cpw-plain-list cpw-stack-xs" data-testid="time-off-list">
          {rows.map((r) => {
            const d = offDays(r, tz);
            const when = wholeDays(r, tz)
              ? d.from === d.to
                ? f.calendarDate(d.from, 'dateLong')
                : `${f.calendarDate(d.from, 'dateLong')} – ${f.calendarDate(d.to, 'dateLong')}`
              : `${shop.date(r.start_at, 'dateTime')} – ${shop.date(r.end_at, 'dateTime')}`;
            const place = placeOf(r);
            return (
              <li key={r.id} className="cpw-cal-off-row">
                <span className="cpw-stack-xs">
                  <span className="cpw-label">{when}</span>
                  {r.reason || place ? (
                    <span className="cpw-caption">
                      {r.reason ? <bdi>{r.reason}</bdi> : null}
                      {r.reason && place ? ' · ' : null}
                      {place ? <bdi>{place}</bdi> : null}
                    </span>
                  ) : null}
                </span>
                {may ? (
                  <Button size="sm" variant="ghost" loading={busy === r.id} onClick={() => void cancel(r.id)}>
                    {t('web.calendar.off.cancel')}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {failed ? (
        <p className="cpw-error-text m-0" role="alert">
          {t('web.calendar.off.cancelFailed')}
        </p>
      ) : null}
      {q.data?.next_cursor ? <p className="cpw-caption">{t('web.calendar.off.more')}</p> : null}
    </section>
  );
}
