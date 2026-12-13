'use client';
// The job part of P-REQ-02 (PP5.T3; Docs/11 Ch.6-7): a booked visit as a job in the request's detail. Copied from
// pwa/src/features/provider/job.tsx (PW4.T2, T4: PW-JOB-01): the job status bar (business-ui) with the buttons the
// server allows (allowed_transitions): Car arrived, Start work, Ready for pickup, Close job (close-job.tsx, in the
// pane instead of a page of its own), Awaiting parts (a dialog: note, estimated completion, cost range), No-show (asks
// first; only from the booked time on) and Cancel visit (with a reason). After closing: the record and the review
// invitation. 409 INVALID_TRANSITION (someone else moved the job) reloads and says what it is now; 403 says to ask
// the owner. The mockup's parts actions (find a part, ask a vendor) stay in place, greyed out and disabled
// (PRV-GD-11: parts search is PX1). Not copied: the 'Add before/after photos' link (the Web UI's portfolio is PP8).
import type { Appointment, AppointmentStatus, AppointmentTransition } from '@carpal/api-contracts';
import { JobStatusBar, type JobAction } from '@carpal/business-ui';
import { useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { Chip } from '@/components/ds/chip';
import { TextField } from '@/components/ds/text-field';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient } from '@/lib/api/query';
import { BASE_CURRENCY, createFormatter, type Formatter } from '@/lib/format';
import { useFormat } from '@/lib/format/client';
import { zonedToUtc } from '@/lib/format/zoned';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { CloseJob } from './close-job';
import { Dialog } from './dialog';
import { JOB_STEPS, awaitingParts, isOpenJob, jobActions, jobStep, type JobActionSpec, type PartsError } from './job-model';
import { MAX_REASON, parseTime, proposeDays, shopTimeZone } from './model';

type Sheet = 'parts' | 'cancel' | 'no_show';

/** The words of a failed status change; INVALID_TRANSITION is handled by the caller (reload and say what changed). */
export function failureKey(err: unknown): MessageKey {
  if (err instanceof ApiProblem && err.status === 403) return 'provider.jobs.errors.forbidden';
  if (err instanceof ApiProblem && err.status === 429) return 'provider.jobs.errors.tooMany';
  if (err instanceof ApiProblem && err.code === 'NETWORK') return 'provider.jobs.errors.offline';
  return 'provider.jobs.errors.failed';
}

export function JobPanel({
  a,
  orgId,
  readAt,
  onChanged,
  onStale,
}: {
  a: Appointment;
  orgId: string;
  /** When the appointment was last read: No-show appears once the booked time has passed. */
  readAt: number;
  onChanged: (next: Appointment) => void;
  /** A 409 INVALID_TRANSITION: the caller reloads and says what the job is now. */
  onStale: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const [busy, setBusy] = useState<AppointmentStatus | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [opened, setOpened] = useState(0);
  const [closing, setClosing] = useState<AppointmentStatus | null>(null); // the status the Close job form opened on
  const [error, setError] = useState<MessageKey | null>(null);
  // What did not save after the job closed (the note, the invoice photo): it stays on screen with the closed job.
  const [afterClose, setAfterClose] = useState<MessageKey[]>([]);
  // What did not save after a status change (the parts cost estimate): shown under the bar until the next action.
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const path = { org_id: orgId, appointment_id: a.id };
  const shop = createFormatter(f.locale, t, shopTimeZone(a, f.timeZone));

  const move = async (body: AppointmentTransition) => {
    setBusy(body.to as AppointmentStatus);
    setError(null);
    setNotice(null);
    try {
      onChanged(await api.api('provider.appointments_transition', { path, body }));
    } catch (err) {
      if (err instanceof ApiProblem && err.code === 'INVALID_TRANSITION') onStale();
      else setError(failureKey(err));
    } finally {
      setBusy(null);
    }
  };

  // The Close job form stays while the job keeps the status it opened on and can still be closed, or once it is closed
  // (a colleague closed it, or our own completion's answer was lost: the form then saves its note and invoice to the
  // closed job). Other row changes (a new version without a status change) keep the form. When the status changed
  // meanwhile (a colleague set Awaiting parts), the form goes (dropping its photos), the panel says what changed, and
  // the actions are live again.
  const closeOpen = closing !== null && (a.status === 'completed' || (a.status === closing && a.allowed_transitions.includes('completed')));
  const closeGone = closing !== null && !closeOpen;

  const specs = jobActions(a, readAt);
  function open(s: JobActionSpec) {
    setError(null);
    setNotice(null);
    if (closeGone) setClosing(null);
    if (s.kind === 'direct') return void move({ to: s.to } as AppointmentTransition);
    if (s.kind === 'close') return setClosing(a.status);
    setOpened((n) => n + 1);
    setSheet(s.kind === 'parts' ? 'parts' : s.kind === 'cancel' ? 'cancel' : 'no_show');
  }
  const actions: JobAction[] = specs.map((s) => ({
    key: s.to,
    label: t(`provider.jobs.actions.${s.to}` as MessageKey),
    variant: s.primary ? 'primary' : s.kind === 'cancel' || s.kind === 'confirm' ? 'ghost' : 'secondary',
    busy: busy === s.to,
    disabled: (busy !== null && busy !== s.to) || closeOpen,
    onClick: () => open(s),
  }));
  const step = jobStep(a.status);

  if (closeOpen)
    return (
      <CloseJob
        a={a}
        orgId={orgId}
        onCancel={() => setClosing(null)}
        onClosed={(next, warnings) => {
          setClosing(null);
          setAfterClose(warnings);
          onChanged(next);
        }}
        onStale={onStale}
      />
    );

  return (
    <section className="cpw-stack-sm" aria-labelledby="job-title" data-testid="job-panel">
      <h3 id="job-title" className="cpw-req-section-title">
        {t('provider.jobs.title')}
      </h3>
      {step >= 0 ? (
        <JobStatusBar
          label={t('provider.jobs.progress')}
          steps={JOB_STEPS.map((k) => ({ key: k, label: t(`provider.jobs.steps.${k}`) }))}
          current={step}
          mark={a.status === 'awaiting_parts' ? t('provider.status.awaiting_parts') : undefined}
          actionsLabel={t('provider.jobs.update')}
          actions={actions}
        >
          {a.status === 'awaiting_parts' ? <PartsInfo a={a} shop={shop} /> : null}
        </JobStatusBar>
      ) : null}
      {error ? (
        <p className="cpw-error" role="alert">
          {t(error)}
        </p>
      ) : null}
      {closeGone && a.status !== 'completed' ? (
        <p className="cpw-error" role="alert">
          {t('provider.jobs.errors.changed', { status: t(`provider.status.${a.status}` as MessageKey) })}
        </p>
      ) : null}
      {notice ? <Banner tone="warn" icon="info" text={t(notice)} /> : null}
      {isOpenJob(a) ? <PartsSoon /> : null}

      {a.status === 'completed' ? <Closed a={a} shop={shop} warnings={afterClose} /> : null}
      {a.status === 'no_show' ? <Banner tone="warn" icon="info" text={t('provider.jobs.noShowDone')} /> : null}
      {a.status === 'cancelled' && a.confirmed_start_at ? (
        <Banner
          tone="warn"
          icon="info"
          text={
            a.cancelled_by === 'provider'
              ? t('provider.jobs.cancelledByShop', { reason: a.cancellation_reason ?? '' })
              : a.cancelled_by === 'requester'
                ? [t('provider.jobs.cancelledByCustomer'), a.cancellation_reason].filter(Boolean).join(' ')
                : t('web.jobs.cancelled')
          }
        />
      ) : null}

      {isOpenJob(a) ? (
        <JobSheet
          key={opened}
          a={a}
          orgId={orgId}
          sheet={sheet}
          onClose={() => setSheet(null)}
          onDone={(next, warning) => {
            setSheet(null);
            setNotice(warning ?? null);
            onChanged(next);
          }}
          onStale={() => {
            setSheet(null);
            onStale();
          }}
        />
      ) : null}
    </section>
  );
}

/** PRV-GD-11: the mockup's parts actions stay in place, greyed out and disabled, until parts search (PX1). */
function PartsSoon() {
  const t = useT();
  return (
    <div className="cpw-job-soon cpw-stack-xs" aria-disabled="true" data-testid="parts-soon">
      <div className="cpw-inline-buttons">
        <Button size="sm" variant="secondary" icon="part" disabled>
          {t('web.jobs.findParts')}
        </Button>
        <Button size="sm" variant="ghost" disabled>
          {t('web.jobs.askVendor')}
        </Button>
      </div>
      <p className="cpw-caption">{t('web.jobs.partsSoon')}</p>
    </div>
  );
}

/** Awaiting parts: the note, the estimated completion at the shop and the cost estimate the customer sees. */
function PartsInfo({ a, shop }: { a: Appointment; shop: Formatter }) {
  const t = useT();
  const f = useFormat();
  const when = a.estimated_completion_to ?? a.estimated_completion_from;
  return (
    <div className="cpw-stack-xs" data-testid="parts-info">
      {a.parts_availability_note ? (
        <p className="cpw-text cpw-user-text" dir="auto">
          {a.parts_availability_note}
        </p>
      ) : null}
      {when ? <p className="cpw-caption">{t('provider.jobs.parts.eta', { time: shop.date(when, 'dateTime') })}</p> : null}
      {a.cost_estimate ? (
        <p className="cpw-caption">
          {t('provider.jobs.parts.estimate', { amount: f.money(a.cost_estimate.amount, a.cost_estimate.currency) })}
        </p>
      ) : null}
    </div>
  );
}

/** After closing: the record, the review invitation, and what did not save after the close. */
function Closed({ a, shop, warnings }: { a: Appointment; shop: Formatter; warnings: readonly MessageKey[] }) {
  const t = useT();
  return (
    <div className="cpw-stack-sm" data-testid="job-closed">
      <Banner
        tone="success"
        icon="check"
        title={
          a.completed_at
            ? t('provider.jobs.closed.title', { time: shop.date(a.completed_at, 'dateTime') })
            : t('provider.jobs.closed.titleNoTime')
        }
        text={a.service_record_id ? t('provider.jobs.closed.record') : t('provider.jobs.closed.noRecord')}
      />
      <Banner tone="info" icon="star" text={t('provider.jobs.closed.review', { name: a.requester_display })} />
      {warnings.map((k) => (
        <Banner key={k} tone="warn" icon="info" text={t(k)} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- dialogs

function JobSheet({
  a,
  orgId,
  sheet,
  onClose,
  onDone,
  onStale,
}: {
  a: Appointment;
  orgId: string;
  sheet: Sheet | null;
  onClose: () => void;
  onDone: (next: Appointment, warning?: MessageKey) => void;
  onStale: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const timeZone = shopTimeZone(a, f.timeZone);
  const shop = createFormatter(f.locale, t, timeZone);
  const [now] = useState(() => Date.now());
  const days = proposeDays(timeZone, now);
  const [day, setDay] = useState(days[0]!);
  const [time, setTime] = useState('');
  const [note, setNote] = useState(a.parts_availability_note ?? '');
  const [costFrom, setCostFrom] = useState('');
  const [costTo, setCostTo] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [fieldError, setFieldError] = useState<PartsError | null>(null);
  const path = { org_id: orgId, appointment_id: a.id };

  const run = async (work: () => Promise<Appointment>, warning?: () => MessageKey | undefined) => {
    setBusy(true);
    setError(null);
    try {
      const next = await work();
      onDone(next, warning?.());
    } catch (err) {
      if (err instanceof ApiProblem && err.code === 'INVALID_TRANSITION') onStale();
      else if (err instanceof ApiProblem && err.fields.some((x) => x.pointer.startsWith('/estimated_completion'))) setFieldError('past');
      else setError(failureKey(err));
    } finally {
      setBusy(false);
    }
  };

  const completionAt = () => {
    const hm = parseTime(time);
    return hm ? zonedToUtc(day, hm[0], timeZone, hm[1]) : null;
  };

  const submit = () => {
    setFieldError(null);
    if (sheet === 'no_show') return void run(() => api.api('provider.appointments_transition', { path, body: { to: 'no_show' } }));
    if (sheet === 'cancel') {
      const text = reason.trim().replace(/[\r\n]+/g, ' ');
      if (!text) return setError('provider.jobs.cancel.required');
      return void run(() =>
        api.api('provider.appointments_transition', { path, body: { to: 'cancelled', cancellation_reason: text.slice(0, MAX_REASON) } }),
      );
    }
    const r = awaitingParts({ note, completionAt: time.trim() ? completionAt() : null, costFrom, costTo }, (from, to) =>
      t('provider.jobs.parts.range', { from: f.money(from, BASE_CURRENCY), to: f.money(to, BASE_CURRENCY) }),
    );
    if ('error' in r) return setFieldError(r.error);
    let estimateLost = false;
    return void run(
      async () => {
        const next = await api.api('provider.appointments_transition', { path, body: r.body });
        if (!r.estimate) return next;
        // The contract's transition has no cost: the upper end of the range is the appointment's cost estimate (W-APP-01
        // shows it). Best effort after the status changed; when it fails the panel says so (the note may not carry it).
        return api
          .api('provider.appointments_update', {
            path,
            body: { cost_estimate: { amount: r.estimate, currency: BASE_CURRENCY } },
            ifMatch: `"v${next.version}"`,
          })
          .catch((err: unknown) => {
            console.warn('cost estimate not saved', err);
            estimateLost = true;
            return next;
          });
      },
      () => (estimateLost ? 'web.jobs.estimateFailed' : undefined),
    );
  };

  const partsError =
    fieldError === 'costFrom' || fieldError === 'costTo'
      ? t('provider.jobs.parts.errors.amount')
      : fieldError === 'costOrder'
        ? t('provider.jobs.parts.errors.order')
        : undefined;

  return (
    <Dialog
      open={sheet !== null}
      onClose={onClose}
      name="job-update"
      title={sheet ? t(`provider.jobs.sheets.${sheet}.title`) : ''}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('provider.requests.sheets.cancel')}
          </Button>
          <Button variant={sheet === 'parts' ? 'primary' : 'secondary'} loading={busy} onClick={submit} data-testid="job-sheet-submit">
            {sheet ? t(`provider.jobs.sheets.${sheet}.submit`) : ''}
          </Button>
        </>
      }
    >
      <div className="cpw-stack">
        {sheet === 'parts' ? (
          <>
            <TextField
              multiline
              rows={3}
              label={t('provider.jobs.parts.note')}
              hint={t('provider.jobs.parts.noteHint')}
              value={note}
              maxLength={400}
              onChange={(e) => setNote(e.target.value)}
            />
            <fieldset className="cpw-fieldset">
              <legend className="cpw-label">{t('provider.jobs.parts.when')}</legend>
              <div className="cpw-req-days" data-testid="eta-days">
                {days.map((d) => (
                  <Chip key={d} selected={d === day} onClick={() => setDay(d)}>
                    {shop.calendarDate(d, 'dateShort')}
                  </Chip>
                ))}
              </div>
              <TextField
                type="time"
                label={t('provider.jobs.parts.time')}
                hint={t('provider.jobs.parts.timeHint')}
                value={time}
                step={900}
                onChange={(e) => setTime(e.target.value)}
                error={fieldError === 'past' ? t('provider.jobs.parts.errors.past') : undefined}
              />
            </fieldset>
            <fieldset className="cpw-fieldset">
              <legend className="cpw-label">{t('provider.jobs.parts.cost')}</legend>
              <div className="cpw-job-pair">
                <TextField
                  label={t('provider.jobs.parts.costFrom')}
                  value={costFrom}
                  inputMode="decimal"
                  onChange={(e) => setCostFrom(e.target.value)}
                  end={<span className="cpw-caption">{BASE_CURRENCY}</span>}
                  error={fieldError === 'costFrom' || fieldError === 'costOrder' ? partsError : undefined}
                />
                <TextField
                  label={t('provider.jobs.parts.costTo')}
                  value={costTo}
                  inputMode="decimal"
                  onChange={(e) => setCostTo(e.target.value)}
                  end={<span className="cpw-caption">{BASE_CURRENCY}</span>}
                  error={fieldError === 'costTo' ? partsError : undefined}
                />
              </div>
              <p className="cpw-caption">{t('provider.jobs.parts.costHint')}</p>
            </fieldset>
          </>
        ) : null}
        {sheet === 'cancel' ? (
          <TextField
            multiline
            rows={2}
            label={t('provider.jobs.cancel.reason')}
            hint={t('provider.jobs.cancel.hint')}
            value={reason}
            maxLength={MAX_REASON}
            onChange={(e) => setReason(e.target.value)}
          />
        ) : null}
        {sheet === 'no_show' ? <p className="cpw-text">{t('provider.jobs.sheets.no_show.text')}</p> : null}
        {error ? (
          <p className="cpw-error" role="alert">
            {t(error)}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
