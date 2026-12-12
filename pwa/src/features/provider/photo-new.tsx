'use client';
// PW-PHO-02 New before/after (provider plan PW7.T4) at /<locale>/provider/photos/new: pick a completed CarPal visit
// (PRV-OQ-06; ?appointment=<id> preselects it, R-17, from the job page), then Before and After photos from the camera
// or the gallery — up to 10 together, each with its own progress, made smaller in the browser first (≤ 2048 px,
// PRV-GD-04; purpose portfolio, owned by the business). "Next" waits until every photo is uploaded and scanned, creates
// the draft showcase (title, service prefilled from the visit, job date, the visit), attaches the photos as
// Before/After pairs and opens PW-PHO-03. Everything is attached before the check starts: the AI check reads only
// attached, scanned photos, so a photo still scanning would look like one without a plate.
import type { Appointment, PortfolioItem } from '@carpal/api-contracts';
import { ShowcaseSteps, StateBlock } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button, buttonClass } from '@/components/ds/button';
import { Icon } from '@/components/ds/icon';
import { TextField } from '@/components/ds/text-field';
import { SelectField } from '@/components/fields/select-field';
import { SkeletonCard, SkeletonList } from '@/components/shell/skeleton';
import { StateView, stateFromProblem } from '@/components/shell/states';
import { useToast } from '@/components/shell/toast';
import { UploadZone, discardGroup, releaseGroup, uploadsOf, useUploads, whenReady } from '@/features/media';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient, useApiQuery } from '@/lib/api/query';
import { useTaxonomyNodes } from '@/lib/config/taxonomy';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { aiOff } from './ai-job';
import { useActiveBusiness } from './context';
import { prefillNode } from './job-model';
import { jobsReadyForPhotos, workshopPath } from './model';
import { LIMIT, MAX_PHOTOS, MAX_TITLE, defaultTitle, jobDateOf, pairPhotos } from './photos-model';
import { vehicleLine } from './requests-model';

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

export function WorkshopPhotoNew({ appointmentId }: { appointmentId: string | null }) {
  const t = useT();
  const locale = useLocale();
  const back = (
    <Link href={workshopPath(locale, 'photos')} className="pwa-link pwa-ws-back">
      <Icon name="back" size={20} /> {t('provider.photos.back')}
    </Link>
  );
  return appointmentId ? <WithVisit appointmentId={appointmentId} back={back} /> : <PickVisit back={back} />;
}

/** No visit chosen yet: the completed visits without a showcase. */
function PickVisit({ back }: { back: ReactNode }) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const { orgId } = useActiveBusiness();
  const steps = useShowcaseSteps();
  const portfolio = useApiQuery('provider.portfolio_list', { path: { org_id: orgId }, query: { limit: LIMIT } });
  const closed = useApiQuery('provider.appointments_list', { path: { org_id: orgId }, query: { group: 'closed', limit: LIMIT } });
  const failed = portfolio.isError || closed.isError;
  const ready = closed.data && portfolio.data ? jobsReadyForPhotos(closed.data.items, portfolio.data.items) : null;
  return (
    <div className="pwa-ws-page">
      {back}
      <h1 className="pwa-ws-title">{t('provider.photos.newTitle')}</h1>
      <ShowcaseSteps {...steps} current={0} />
      <p className="pwa-text-body m-0">{t('provider.photos.pick')}</p>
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
        <SkeletonList count={3} label={t('provider.photos.pick')} />
      ) : ready.length === 0 ? (
        <StateBlock kind="empty" title={t('provider.photos.noJobs')} />
      ) : (
        <ul className="pwa-ws-list" data-testid="pick-visit">
          {ready.map((a) => (
            <li key={a.id}>
              <Link
                href={`${workshopPath(locale, 'photos/new')}?appointment=${encodeURIComponent(a.id)}`}
                className="pwa-card pwa-ws-job pwa-ws-job-link"
              >
                <span className="pwa-stack-xs pwa-ws-job-body">
                  <span className="pwa-text-body">
                    <bdi>{a.requester_display}</bdi> · <bdi>{vehicleLine(a.vehicle, f.digits)}</bdi>
                  </span>
                  <span className="pwa-text-caption">
                    {[
                      a.service_task?.text ?? a.service_system?.text,
                      a.completed_at ? t('provider.photos.completedOn', { date: f.date(a.completed_at, 'dateShort') }) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <Icon name="next" size={20} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function WithVisit({ appointmentId, back }: { appointmentId: string; back: ReactNode }) {
  const t = useT();
  const locale = useLocale();
  const { orgId } = useActiveBusiness();
  const path = { org_id: orgId, appointment_id: appointmentId };
  const q = useApiQuery('provider.appointments_get', { path }, { staleTime: 30_000 });
  const portfolio = useApiQuery('provider.portfolio_list', { path: { org_id: orgId }, query: { limit: LIMIT } });
  const a = q.data;
  if (!a)
    return q.isPending ? (
      <SkeletonCard lines={6} />
    ) : (
      <div className="pwa-ws-page">
        {back}
        <StateView kind={stateFromProblem(q.error)} t={t} />
      </div>
    );
  if (a.status !== 'completed')
    return (
      <div className="pwa-ws-page">
        {back}
        <Banner tone="warn" icon="info" text={t('provider.photos.notCompleted')} />
      </div>
    );
  const existing = portfolio.data?.items.find((p) => p.appointment_id === a.id && p.status !== 'archived');
  if (existing)
    return (
      <div className="pwa-ws-page">
        {back}
        <Banner tone="info" icon="info" text={t('provider.photos.already')} />
        <Link href={workshopPath(locale, `photos/${encodeURIComponent(existing.id)}`)} className={buttonClass({ variant: 'primary' })}>
          <span className="cp-btn-label">{t('provider.photos.openShowcase')}</span>
        </Link>
      </div>
    );
  return <NewForm a={a} orgId={orgId} back={back} />;
}

function NewForm({ a, orgId, back }: { a: Appointment; orgId: string; back: ReactNode }) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const router = useRouter();
  const api = useApiClient();
  const toast = useToast();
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
  const [formError, setFormError] = useState<string | null>(null);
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
        t(
          err instanceof ApiProblem && err.status === 403
            ? 'provider.photos.errors.forbidden'
            : err instanceof ApiProblem && err.code === 'NETWORK'
              ? 'provider.photos.errors.offline'
              : 'provider.photos.errors.failed',
        ),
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
    if (missed) toast(t('provider.photos.attachFailed', { count: missed }));
    void queryClient.invalidateQueries({ queryKey: ['provider.portfolio_list'] });
    // 4. The AI check (plates and faces, caption draft) starts once, now that every photo is on the item; the check
    // screen follows the job. Staff runs ask the owner (publish_showcase approval); the AI may be off.
    let then = 'check=1';
    try {
      const job = await api.api('ai.showcase_compose', {
        path: { org_id: orgId, item_id: item.id },
        body: { locale: item.content_locale },
      });
      then = `job=${encodeURIComponent(job.id)}`;
    } catch (err) {
      if (aiOff(err)) then = 'ai=off';
    }
    router.replace(`${workshopPath(locale, `photos/${encodeURIComponent(item.id)}`)}?${then}`);
  };

  return (
    <form className="pwa-ws-page pwa-stack" onSubmit={(e) => void submit(e)} noValidate aria-labelledby="photo-new-title">
      {back}
      <header className="pwa-stack-xs">
        <h1 id="photo-new-title" className="pwa-ws-title">
          {t('provider.photos.newTitle')}
        </h1>
        <p className="pwa-text-body m-0">
          <bdi>{a.requester_display}</bdi> · <bdi>{vehicleLine(a.vehicle, f.digits)}</bdi>
        </p>
      </header>
      <ShowcaseSteps {...steps} current={0} />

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
      <p className={errors.photos ? 'pwa-error-text m-0' : 'pwa-text-caption m-0'} role={errors.photos ? 'alert' : undefined}>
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

      {formError ? <Banner tone="danger" text={formError} /> : null}
      <div className="pwa-sticky-actions">
        <Button type="submit" variant="primary" loading={busy} data-testid="photo-new-next">
          {busy ? t('provider.photos.waiting') : t('provider.photos.next')}
        </Button>
        <Link
          href={workshopPath(locale, 'photos')}
          className={buttonClass({ variant: 'ghost' })}
          onClick={() => {
            discardGroup(beforeGroup);
            discardGroup(afterGroup);
          }}
        >
          <span className="cp-btn-label">{t('common.actions.cancel')}</span>
        </Link>
      </div>
    </form>
  );
}
