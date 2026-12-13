'use client';
// Close job in the request's detail (PP5.T3; Docs/11 Ch.7; RF-12). Copied from pwa/src/features/provider/close-job.tsx
// (PW4.T3): service system and task prefilled from the request (the pre-visit report's likely services, else the
// request's labels), labour and parts cost (cost_breakdown, their sum as final_cost, in the base currency), optional
// part lines with part numbers (business-ui PartLines), warranty, invoice photo and internal note. Field errors from
// the server show beside their field. Completion creates the service record and the review invitation.
// The contract's completion has no invoice or internal note: the note goes to provider.note_create (internal) and the
// invoice photo to a job log of the visit (provider.job_log_create, then media.attach role evidence). What fails after
// the job closed is said on the closed job (the Web UI has no toasts), not lost.
// Changed from the PWA: a form in the pane, not a page; Cancel goes back to the job.
import type { Appointment } from '@carpal/api-contracts';
import { PartLines, type PartLine } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { TextField } from '@/components/ds/text-field';
import { SelectField } from '@/components/fields/select-field';
import { UploadZone, discardGroup, releaseGroup, uploadsOf, whenReady } from '@/features/media';
import type { ApiClient } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';
import { apiQueryKey, useApiClient, useApiQuery } from '@/lib/api/query';
import { BASE_CURRENCY } from '@/lib/format';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { useTaxonomyNodes } from '@/lib/taxonomy';
import {
  closeFieldOf,
  closeJob,
  jobLogDate,
  parseMoney,
  prefillNode,
  sumMoney,
  type CloseDraft,
  type CloseErrors,
  type CloseField,
} from './job-model';
import { MAX_NOTE } from './model';

const ERROR_KEYS: Record<CloseField, MessageKey> = {
  system: 'provider.jobs.close.errors.system',
  task: 'provider.jobs.close.errors.task',
  labour: 'provider.jobs.close.errors.amount',
  parts: 'provider.jobs.close.errors.amount',
  lines: 'provider.jobs.close.errors.lines',
  warranty: 'provider.jobs.close.errors.warranty',
  total: 'provider.jobs.close.errors.total',
};

export function CloseJob({
  a,
  orgId,
  onCancel,
  onClosed,
  onStale,
}: {
  a: Appointment;
  orgId: string;
  onCancel: () => void;
  /** The closed job, and what did not save after it closed (the note, the invoice). */
  onClosed: (next: Appointment, warnings: MessageKey[]) => void;
  onStale: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const path = { org_id: orgId, appointment_id: a.id };
  // 404 = no report: the prefill then uses the request's labels only (the detail already asked for it).
  const report = useApiQuery('pre_visit.provider_get', { path }, { retry: false, staleTime: 60_000 });
  const likely = (report.data?.likely_services ?? []).map((s) => s.node_id);
  const group = `job-invoice:${a.id}`;

  const [d, setD] = useState<Omit<CloseDraft, 'systemId' | 'taskId' | 'lines'>>({ labour: '', parts: '', warranty: '' });
  const [lines, setLines] = useState<PartLine[]>([]);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<CloseErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD((cur) => ({ ...cur, [k]: v }));

  // System and task: the user's choice, else the prefill from the request once the lists are in (null = not chosen).
  const [systemChoice, setSystemChoice] = useState<string | null>(null);
  const [taskChoice, setTaskChoice] = useState<string | null>(null);
  const systems = useTaxonomyNodes('service_system');
  const systemId = systemChoice ?? (systems.data ? prefillNode(systems.data, a.service_system?.text, likely) : '');
  const tasks = useTaxonomyNodes('service_task', systemId || null, !!systemId);
  const taskId = taskChoice ?? (tasks.data ? prefillNode(tasks.data, a.service_task?.text, likely) : '');

  const labour = parseMoney(d.labour);
  const parts = parseMoney(d.parts);
  const total = labour || parts ? sumMoney([labour, parts].filter((x): x is string => !!x)) : null;

  // Photos still in the group when the form goes away unsaved (cancelled, or the job changed meanwhile) are dropped;
  // a closed job has released them by then.
  useEffect(() => () => discardGroup(group), [group]);

  const cancel = () => {
    if (uploadsOf(group).length) discardGroup(group);
    onCancel();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const lineRows = lines.map((l) => ({ name: l.name, partNumber: l.partNumber, quantity: l.quantity }));
    const r = closeJob({ ...d, systemId, taskId, lines: lineRows }, BASE_CURRENCY);
    if ('errors' in r) return setErrors(r.errors);
    setErrors({});
    setBusy(true);
    let next: Appointment;
    try {
      next = await api.api('provider.appointments_transition', { path, body: r.body });
    } catch (err) {
      // Not closable any more: when the job is closed (our answer was lost, or a colleague closed it) the note and the
      // invoice still go to it below; otherwise the detail reloads and the panel drops the form and says what changed
      // (the job cannot be closed from there anyway).
      const now =
        err instanceof ApiProblem && err.code === 'INVALID_TRANSITION'
          ? await api.api('provider.appointments_get', { path }).catch(() => null)
          : null;
      if (now?.status === 'completed') next = now;
      else {
        setBusy(false);
        if (err instanceof ApiProblem && err.code === 'INVALID_TRANSITION') {
          if (now) setFormError(t('provider.jobs.errors.changed', { status: t(`provider.status.${now.status}` as MessageKey) }));
          return onStale();
        }
        if (err instanceof ApiProblem && err.fields.length) {
          const fields: CloseErrors = {};
          for (const x of err.fields) {
            const k = closeFieldOf(x.pointer);
            if (k) fields[k] = true;
          }
          if (Object.keys(fields).length) return setErrors(fields);
        }
        return setFormError(
          t(
            err instanceof ApiProblem && err.status === 403
              ? 'provider.jobs.errors.forbidden'
              : err instanceof ApiProblem && err.code === 'NETWORK'
                ? 'provider.jobs.errors.offline'
                : 'provider.jobs.errors.failed',
          ),
        );
      }
    }
    // After the job is closed: the internal note, then the invoice photo (best effort; the job stays closed).
    const warnings: MessageKey[] = [];
    const text = note.trim();
    if (text) {
      const saved = await api
        .api('provider.note_create', { path, body: { note_type: 'internal', body: text.slice(0, MAX_NOTE), content_locale: locale } })
        .then(() => true)
        .catch(() => false);
      if (saved) void queryClient.invalidateQueries({ queryKey: apiQueryKey('provider.notes_list', { path, query: { limit: 50 } }) });
      else warnings.push('provider.jobs.close.noteFailed');
    }
    if (uploadsOf(group).some((u) => u.state.phase !== 'failed')) {
      const ok = await attachInvoice(api, orgId, next, r.body.service_record!, group);
      if (!ok) warnings.push('provider.jobs.close.invoiceFailed');
    } else releaseGroup(group);
    setBusy(false);
    onClosed(next, warnings);
  };

  const err = (k: CloseField) => (errors[k] ? t(ERROR_KEYS[k]) : undefined);
  return (
    <form className="cpw-stack" onSubmit={(e) => void submit(e)} noValidate aria-labelledby="close-title" data-testid="close-job">
      <h3 id="close-title" className="cpw-req-section-title">
        {t('provider.jobs.close.title')}
      </h3>

      <div className="cpw-job-pair">
        <SelectField
          label={t('provider.jobs.close.system')}
          value={systemId}
          onChange={(id) => {
            setSystemChoice(id);
            setTaskChoice(null);
          }}
          placeholder={t('provider.jobs.close.chooseSystem')}
          options={(systems.data ?? []).map((n) => ({ value: n.id, label: n.name.text }))}
          error={err('system')}
          required
        />
        <SelectField
          label={t('provider.jobs.close.task')}
          value={taskId}
          onChange={(id) => setTaskChoice(id)}
          placeholder={systemId ? t('provider.jobs.close.anyTask') : t('provider.jobs.close.systemFirst')}
          options={(tasks.data ?? []).map((n) => ({ value: n.id, label: n.name.text }))}
          disabled={!systemId}
          error={err('task')}
        />
      </div>

      <fieldset className="cpw-fieldset">
        <legend className="cpw-label">{t('provider.jobs.close.cost')}</legend>
        <div className="cpw-job-pair">
          <TextField
            label={t('provider.jobs.close.labour')}
            value={d.labour}
            inputMode="decimal"
            onChange={(e) => set('labour', e.target.value)}
            end={<span className="cpw-caption">{BASE_CURRENCY}</span>}
            error={err('labour')}
          />
          <TextField
            label={t('provider.jobs.close.parts')}
            value={d.parts}
            inputMode="decimal"
            onChange={(e) => set('parts', e.target.value)}
            end={<span className="cpw-caption">{BASE_CURRENCY}</span>}
            error={err('parts')}
          />
        </div>
        {errors.total ? (
          <p className="cpw-error" role="alert">
            {t(ERROR_KEYS.total)}
          </p>
        ) : total ? (
          <p className="cpw-caption" data-testid="close-total">
            {t('provider.jobs.close.total', { amount: f.money(total, BASE_CURRENCY) })}
          </p>
        ) : null}
      </fieldset>

      <PartLines
        rows={lines}
        onChange={setLines}
        error={err('lines')}
        words={{
          legend: t('provider.jobs.close.lines'),
          name: t('provider.jobs.close.partName'),
          partNumber: t('provider.jobs.close.partNumber'),
          quantity: t('provider.jobs.close.quantity'),
          add: t('provider.jobs.close.addPart'),
          remove: (n) => t('provider.jobs.close.removePart', { n: f.number(n) }),
        }}
      />
      {lines.length === 0 ? null : <p className="cpw-caption">{t('provider.jobs.close.linesHint')}</p>}

      <TextField
        label={t('provider.jobs.close.warranty')}
        hint={t('provider.jobs.close.warrantyHint')}
        value={d.warranty}
        maxLength={500}
        onChange={(e) => set('warranty', e.target.value)}
        error={err('warranty')}
      />

      <UploadZone
        group={group}
        purpose="job_log_photo"
        organizationId={orgId}
        label={t('provider.jobs.close.invoice')}
        hint={t('provider.jobs.close.invoiceHint')}
      />

      <TextField
        multiline
        rows={3}
        label={t('provider.jobs.close.note')}
        hint={t('provider.jobs.close.noteHint')}
        value={note}
        maxLength={MAX_NOTE}
        onChange={(e) => setNote(e.target.value)}
      />

      <p className="cpw-caption">{t('provider.jobs.close.after')}</p>
      {formError ? <Banner tone="danger" text={formError} /> : null}
      <div className="cpw-inline-buttons">
        <Button type="submit" variant="primary" loading={busy} data-testid="close-submit">
          {t('provider.jobs.close.submit')}
        </Button>
        <Button type="button" variant="ghost" onClick={cancel} disabled={busy}>
          {t('common.actions.cancel')}
        </Button>
      </div>
    </form>
  );
}

/**
 * The invoice photo of a closed job: a job log of the visit, then each photo attached to it as evidence once it is
 * clean. The form stays busy until every photo is attached, so a failure can be said on the closed job: false when the
 * job log failed, a photo never became clean, or an attach failed.
 */
async function attachInvoice(
  api: ApiClient,
  orgId: string,
  a: Appointment,
  record: { service_system_node_id: string; service_task_node_id?: string },
  group: string,
): Promise<boolean> {
  let jobLogId: string;
  try {
    const log = await api.api('provider.job_log_create', {
      path: { org_id: orgId },
      body: {
        job_date: jobLogDate(a.completed_at, Date.now()),
        service_system_node_id: record.service_system_node_id,
        ...(record.service_task_node_id ? { service_task_node_id: record.service_task_node_id } : {}),
        appointment_id: a.id,
        ...(a.service_record_id ? { service_record_id: a.service_record_id } : {}),
      },
    });
    jobLogId = log.id;
  } catch (err) {
    console.warn('invoice job log not saved', err);
    discardGroup(group);
    return false;
  }
  // Each photo is attached once its upload is clean; any that never becomes clean or fails to attach is a warning.
  const photos = uploadsOf(group);
  releaseGroup(group);
  const attached = await Promise.all(
    photos.map(async (u, i) => {
      if (u.state.phase === 'failed') return true;
      const asset = await whenReady(u.id);
      if (!asset) return false;
      return api
        .api('media.attach', {
          body: { media_asset_id: asset.id, attached_to: { type: 'provider_job_log', id: jobLogId }, role: 'evidence', display_order: i },
        })
        .then(() => true)
        .catch((e: unknown) => {
          console.warn('invoice photo not attached', e);
          return false;
        });
    }),
  );
  return attached.every(Boolean);
}
