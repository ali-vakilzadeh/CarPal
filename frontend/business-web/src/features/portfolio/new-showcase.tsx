'use client';
// Create showcase (provider plan PP8.T2, the start of P-PORT-02) in the portfolio's pane: pick a completed CarPal
// visit (?new=1; PRV-OQ-06), then Before and After photos, up to 10 together, made smaller in the browser first
// (≤ 2048 px, PRV-GD-04; purpose portfolio). "Next" waits until every photo is uploaded and scanned, creates the draft
// showcase (title, service prefilled from the visit, job date, the visit), attaches the photos as Before/After pairs,
// starts the AI composer once (ai.showcase_compose: the check reads only attached, scanned photos) and opens the
// editor (?i=<item>&job=<job>). Copied from pwa/src/features/provider/photo-new.tsx (PW7.T4); a photo that could not
// be attached is reported in the editor (?missed=n) instead of a toast.
import type { Appointment, PortfolioItem } from '@carpal/api-contracts';
import { ShowcaseSteps, StateBlock } from '@carpal/business-ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { TextField } from '@/components/ds/text-field';
import { SelectField } from '@/components/fields/select-field';
import { UploadZone, discardGroup, releaseGroup, uploadsOf, useUploads, whenReady } from '@/features/media';
import { aiOff, prefillNode, vehicleLine } from '@/features/requests';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient, useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { useTaxonomyNodes } from '@/lib/taxonomy';
import { LIMIT, MAX_PHOTOS, MAX_TITLE, allShowcases, defaultTitle, jobDateOf, jobsReadyForPhotos, pairPhotos } from './model';

type HrefOf = (changes: Record<string, string | null>) => string;

export function useShowcaseSteps() {
  const t = useT();
  return {
    label: t('provider.photos.steps.label'),
    steps: [
      { key: 'photos', label: t('provider.photos.steps.photos') },
      { key: 'check', label: t('provider.photos.steps.check') },
      { key: 'send', label: t('provider.photos.steps.send') },
    ],
  };
}

export const useAllShowcases = (orgId: string) => {
  const api = useApiClient();
  return useQuery({ queryKey: ['provider.portfolio_list', 'all', orgId], queryFn: () => allShowcases(api, orgId) });
};

export function NewShowcase({ orgId, appointmentId, hrefOf }: { orgId: string; appointmentId: string | null; hrefOf: HrefOf }) {
  return appointmentId ? <WithVisit orgId={orgId} appointmentId={appointmentId} hrefOf={hrefOf} /> : <PickVisit orgId={orgId} hrefOf={hrefOf} />;
}

/** No visit chosen yet: the completed visits without a showcase. */
function PickVisit({ orgId, hrefOf }: { orgId: string; hrefOf: HrefOf }) {
  const t = useT();
  const f = useFormat();
  const steps = useShowcaseSteps();
  const portfolio = useAllShowcases(orgId);
  const closed = useApiQuery('provider.appointments_list', { path: { org_id: orgId }, query: { group: 'closed', limit: LIMIT } });
  const failed = portfolio.isError || closed.isError;
  const ready = closed.data && portfolio.data ? jobsReadyForPhotos(closed.data.items, portfolio.data) : null;
  return (
    <div className="cpw-port-form">
      <h2 className="cpw-port-title">{t('web.portfolio.create')}</h2>
      <ShowcaseSteps {...steps} current={0} />
      <p className="cpw-text-body">{t('provider.photos.pick')}</p>
      {failed ? (
        <StateBlock
          kind="error"
          title={t('provider.photos.loadError')}
          action={
            <Button
              onClick={() => {
                void portfolio.refetch();
                void closed.refetch();
              }}
            >
              {t('common.actions.retry')}
            </Button>
          }
        />
      ) : !ready ? (
        <div className="cpw-skeleton" aria-busy="true" aria-label={t('provider.photos.pick')} />
      ) : ready.length === 0 ? (
        <StateBlock kind="empty" title={t('provider.photos.noJobs')} />
      ) : (
        <ul className="cpw-port-list" data-testid="pick-visit">
          {ready.map((a) => (
            <li key={a.id}>
              <Link href={hrefOf({ new: a.id })} className="cpw-port-job" replace>
                <span className="cpw-port-job-body">
                  <span>
                    <bdi>{a.requester_display}</bdi> · <bdi>{vehicleLine(a.vehicle, f.digits)}</bdi>
                  </span>
                  <span className="cpw-caption">
                    {[
                      a.service_task?.text ?? a.service_system?.text,
                      a.completed_at ? t('provider.photos.completedOn', { date: f.date(a.completed_at, 'dateShort') }) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function WithVisit({ orgId, appointmentId, hrefOf }: { orgId: string; appointmentId: string; hrefOf: HrefOf }) {
  const t = useT();
  const q = useApiQuery('provider.appointments_get', { path: { org_id: orgId, appointment_id: appointmentId } }, { staleTime: 30_000 });
  const portfolio = useAllShowcases(orgId);
  const a = q.data;
  if (!a)
    return q.isPending ? (
      <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.portfolio.create')} />
    ) : (
      <StateBlock
        kind="error"
        title={t('web.portfolio.visitError')}
        action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
      />
    );
  if (a.status !== 'completed') return <Banner tone="warn" icon="info" text={t('provider.photos.notCompleted')} />;
  if (!portfolio.data)
    return portfolio.isPending ? (
      <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.portfolio.create')} />
    ) : (
      <StateBlock
        kind="error"
        title={t('provider.photos.loadError')}
        action={<Button onClick={() => void portfolio.refetch()}>{t('common.actions.retry')}</Button>}
      />
    );
  const existing = portfolio.data.find((p) => p.appointment_id === a.id && p.status !== 'archived');
  if (existing)
    return (
      <div className="cpw-port-form">
        <Banner tone="info" icon="info" text={t('provider.photos.already')} />
        <Link href={hrefOf({ i: existing.id })} className="cpw-link" replace>
          {t('provider.photos.openShowcase')}
        </Link>
      </div>
    );
  return <NewForm a={a} orgId={orgId} hrefOf={hrefOf} />;
}

function NewForm({ a, orgId, hrefOf }: { a: Appointment; orgId: string; hrefOf: HrefOf }) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const router = useRouter();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const steps = useShowcaseSteps();
  const beforeGroup = `showcase-before:${a.id}`;
  const afterGroup = `showcase-after:${a.id}`;
  const before = useUploads(beforeGroup);
  const after = useUploads(afterGroup);
  const total = before.length + after.length;

  const work = a.service_task?.text ?? a.service_system?.text ?? null;
  const [title, setTitle] = useState(() => defaultTitle(work, vehicleLine(a.vehicle, f.digits), t('provider.photos.titleFallback')));
  const [systemChoice, setSystemChoice] = useState<string | null>(null);
  const systems = useTaxonomyNodes('service_system');
  const systemId = systemChoice ?? (systems.data ? prefillNode(systems.data, a.service_system?.text, []) : '');
  const tasks = useTaxonomyNodes('service_task', systemId || null, !!systemId);
  const taskId = systemChoice ? '' : tasks.data ? prefillNode(tasks.data, a.service_task?.text, []) : '';

  const [errors, setErrors] = useState<{ title?: boolean; system?: boolean; photos?: MessageKey }>({});
  const [formError, setFormError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const name = title.trim();
    const next: typeof errors = {};
    if (name.length < 3 || name.length > MAX_TITLE) next.title = true;
    if (!systemId) next.system = true;
    const live = [...uploadsOf(beforeGroup), ...uploadsOf(afterGroup)].filter((u) => u.state.phase !== 'failed');
    if (live.length === 0) next.photos = 'provider.photos.errors.noPhotos';
    else if (uploadsOf(afterGroup).every((u) => u.state.phase === 'failed')) next.photos = 'provider.photos.errors.noAfter';
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    // 1. Every photo uploaded and scanned (a failed one is left out and stays listed to retry or remove).
    const ready = async (group: string) => {
      const ids: string[] = [];
      for (const u of uploadsOf(group)) {
        if (u.state.phase === 'failed') continue;
        const asset = await whenReady(u.id);
        if (!asset) return null;
        ids.push(asset.id);
      }
      return ids;
    };
    const [b, af] = await Promise.all([ready(beforeGroup), ready(afterGroup)]);
    if (!b || !af) {
      setBusy(false);
      return setErrors({ photos: 'provider.photos.errors.photoFailed' });
    }
    // 2. The draft showcase.
    let item: PortfolioItem;
    try {
      item = await api.api('provider.portfolio_create', {
        path: { org_id: orgId },
        body: {
          title: name,
          content_locale: locale === 'fa' ? 'fa' : 'en',
          service_system_node_id: systemId,
          ...(taskId ? { service_task_node_id: taskId } : {}),
          job_date: jobDateOf(a.completed_at, Date.now()),
          appointment_id: a.id,
          ...(a.service_record_id ? { service_record_id: a.service_record_id } : {}),
          visibility: 'public',
        },
      });
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiProblem && err.fields.length) {
        const fields: typeof errors = {};
        for (const x of err.fields) {
          if (x.pointer.startsWith('/title')) fields.title = true;
          if (x.pointer.startsWith('/service_')) fields.system = true;
        }
        if (Object.keys(fields).length) return setErrors(fields);
      }
      return setFormError(
        err instanceof ApiProblem && err.status === 403
          ? 'provider.photos.errors.forbidden'
          : err instanceof ApiProblem && err.code === 'NETWORK'
            ? 'provider.photos.errors.offline'
            : 'provider.photos.errors.failed',
      );
    }
    // 3. The photos as Before/After pairs, all attached before the check starts.
    let missed = 0;
    for (const p of pairPhotos(b, af)) {
      await api.api('media.attach', { body: { ...p, attached_to: { type: 'portfolio_item', id: item.id } } }).catch(() => {
        missed++;
      });
    }
    releaseGroup(beforeGroup);
    releaseGroup(afterGroup);
    void queryClient.invalidateQueries({ queryKey: ['provider.portfolio_list'] });
    // 4. The AI composer (plates and faces, caption, tags) starts once, now that every photo is on the item; the editor
    // follows the job. Staff runs ask the owner; the AI may be off.
    const then: Record<string, string | null> = { i: item.id, missed: missed ? String(missed) : null };
    try {
      const job = await api.api('ai.showcase_compose', { path: { org_id: orgId, item_id: item.id }, body: { locale: item.content_locale } });
      then.job = job.id;
    } catch (err) {
      if (aiOff(err)) then.ai = 'off';
    }
    router.replace(hrefOf(then));
  };

  return (
    <form className="cpw-port-form" onSubmit={(e) => void submit(e)} noValidate aria-labelledby="showcase-new-title" data-testid="showcase-form">
      <header className="cpw-port-form-head">
        <h2 id="showcase-new-title" className="cpw-port-title">
          {t('web.portfolio.create')}
        </h2>
        <p className="cpw-text-body">
          <bdi>{a.requester_display}</bdi> · <bdi>{vehicleLine(a.vehicle, f.digits)}</bdi>
        </p>
      </header>
      <ShowcaseSteps {...steps} current={0} />

      <div className="cpw-port-uploads">
        <UploadZone
          group={beforeGroup}
          purpose="portfolio"
          organizationId={orgId}
          resize
          paste={false}
          max={MAX_PHOTOS - after.length}
          label={t('provider.photos.before')}
          hint={t('provider.photos.beforeHint')}
        />
        <UploadZone
          group={afterGroup}
          purpose="portfolio"
          organizationId={orgId}
          resize
          max={MAX_PHOTOS - before.length}
          label={t('provider.photos.after')}
          hint={t('provider.photos.afterHint')}
        />
      </div>
      <p className={errors.photos ? 'cpw-error' : 'cpw-caption'} role={errors.photos ? 'alert' : undefined}>
        {errors.photos ? t(errors.photos) : t('provider.photos.limit', { count: total, max: MAX_PHOTOS })}
      </p>

      <TextField
        label={t('provider.photos.titleLabel')}
        value={title}
        maxLength={MAX_TITLE}
        onChange={(e) => setTitle(e.target.value)}
        error={errors.title ? t('provider.photos.errors.title') : undefined}
        required
      />
      <SelectField
        label={t('provider.photos.system')}
        value={systemId}
        onChange={(id) => setSystemChoice(id)}
        placeholder={t('provider.jobs.close.chooseSystem')}
        options={(systems.data ?? []).map((n) => ({ value: n.id, label: n.name.text }))}
        error={errors.system ? t('provider.jobs.close.errors.system') : undefined}
        required
      />

      {formError ? <Banner tone="danger" text={t(formError)} /> : null}
      <div className="cpw-port-actions">
        <Button type="submit" variant="primary" loading={busy} data-testid="showcase-next">
          {busy ? t('provider.photos.waiting') : t('provider.photos.next')}
        </Button>
        <Link
          href={hrefOf({})}
          className="cpw-link"
          replace
          onClick={() => {
            discardGroup(beforeGroup);
            discardGroup(afterGroup);
          }}
        >
          {t('common.actions.cancel')}
        </Link>
      </div>
    </form>
  );
}
