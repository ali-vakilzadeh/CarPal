'use client';
// P-ONB-05 "Photos of your work" in the Web UI (provider plan PP4.T1; Docs/11 Ch.2). The owner adds past jobs one at a
// time: a title, the service, an optional day, and Before and After photos (up to 10 a job, made smaller in the
// browser first; purpose portfolio, owned by the business). "Save this job" waits until every photo is uploaded and
// scanned, creates the portfolio item and attaches the photos as Before/After pairs.
// Every item stays private (visibility 'private', never published here): showcases customers see come only from jobs
// booked through CarPal, with the customer's consent (owner decision PRV-OQ-06); photos of walk-in jobs wait for NX-01.
// The AI grouping of many photos into jobs, plate blurring and captions are not part of this step (PRV-BR-20, PP4b).
// The step can be left with no job at all.
import type { PortfolioItem } from '@carpal/api-contracts';
import { StateBlock } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { Badge } from '@/components/ds/badge';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { cx } from '@/components/ds/cx';
import { Icon } from '@/components/ds/icon';
import { TextField } from '@/components/ds/text-field';
import { UploadZone, discardGroup, releaseGroup, uploadsOf, useUploads, whenReady } from '@/features/media';
import { ApiProblem } from '@/lib/api/problem';
import { apiQueryKey, useApiClient, useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { useTaxonomyNodes } from '@/lib/taxonomy';
import { MAX_JOB_PHOTOS, MAX_TITLE, MIN_TITLE, jobDateOk, pairPhotos, todayIso } from './model';
import { StepActions, StepFailed, type SetupData, type StepDone } from './onboarding';

const LIST = { limit: 50 } as const;

type JobErrors = Partial<Record<'title' | 'system' | 'date' | 'photos', MessageKey>>;

export default function PortfolioStep({ orgId, onDone }: { orgId: string; data: SetupData; onDone: StepDone }) {
  const t = useT();
  const path = { org_id: orgId };
  const items = useApiQuery('provider.portfolio_list', { path, query: LIST });
  const jobs = (items.data?.items ?? []).filter((p) => p.status !== 'archived');
  const beforeGroup = `onboarding-before:${orgId}`;
  const afterGroup = `onboarding-after:${orgId}`;
  const started = useUploads(beforeGroup).length + useUploads(afterGroup).length;
  const [saving, setSaving] = useState<'next' | 'later' | null>(null);
  const [failed, setFailed] = useState<MessageKey | null>(null);

  const finish = async (later: boolean) => {
    setFailed(null);
    // Photos chosen for a job not saved yet would be lost: save or remove them first.
    if (started > 0) return setFailed('web.onboarding.portfolio.unsaved');
    setSaving(later ? 'later' : 'next');
    try {
      await onDone({}, { later });
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="cpw-onb-form">
      <Banner tone="info" icon="lock" title={t('web.onboarding.portfolio.privateTitle')} text={t('web.onboarding.portfolio.intro')} />
      <section className="cpw-onb-form" aria-labelledby="onb-jobs">
        <h2 id="onb-jobs" className="cpw-onb-section-title">
          {t('web.onboarding.portfolio.jobs')}
        </h2>
        {items.isError ? (
          <StateBlock
            kind="error"
            headingLevel={3}
            title={t('web.onboarding.portfolio.loadError')}
            action={<Button onClick={() => void items.refetch()}>{t('common.actions.retry')}</Button>}
          />
        ) : !items.data ? (
          <p className="cpw-text-caption m-0" role="status">
            {t('web.onboarding.portfolio.loading')}
          </p>
        ) : jobs.length === 0 ? (
          <p className="cpw-text-caption m-0">{t('web.onboarding.portfolio.none')}</p>
        ) : (
          <ul className="cpw-onb-jobs" data-testid="onboarding-jobs">
            {jobs.map((p) => (
              <JobRow key={p.id} item={p} />
            ))}
          </ul>
        )}
      </section>
      <JobForm orgId={orgId} beforeGroup={beforeGroup} afterGroup={afterGroup} />
      <form
        className="cpw-onb-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void finish(false);
        }}
      >
        <StepFailed message={failed} />
        <StepActions saving={saving} onLater={() => void finish(true)}>
          {t('provider.onboarding.next')}
        </StepActions>
      </form>
    </div>
  );
}

function JobRow({ item }: { item: PortfolioItem }) {
  const t = useT();
  const f = useFormat();
  const photos = item.media.length;
  return (
    <li className="cpw-onb-job">
      <Icon name="image" size={20} />
      <span className="cpw-onb-job-body">
        <bdi className="cpw-text-body">{item.title}</bdi>
        <span className="cpw-text-caption">
          {[item.job_date ? f.calendarDate(item.job_date, 'dateShort') : null, t('web.onboarding.portfolio.photos', { count: photos })]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
      <Badge tone="neutral" icon="lock">
        {t('web.onboarding.portfolio.private')}
      </Badge>
    </li>
  );
}

function JobForm({ orgId, beforeGroup, afterGroup }: { orgId: string; beforeGroup: string; afterGroup: string }) {
  const t = useT();
  const api = useApiClient();
  const locale = useLocale();
  const queryClient = useQueryClient();
  const before = useUploads(beforeGroup);
  const after = useUploads(afterGroup);
  const systems = useTaxonomyNodes('service_system');
  const today = useMemo(() => todayIso(new Date()), []);
  const [title, setTitle] = useState('');
  const [systemId, setSystemId] = useState('');
  const [jobDate, setJobDate] = useState('');
  const [errors, setErrors] = useState<JobErrors>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setTitle('');
    setSystemId('');
    setJobDate('');
    setErrors({});
  };

  const save = async () => {
    setFailed(null);
    setSaved(null);
    const name = title.trim();
    const found: JobErrors = {};
    if (name.length < MIN_TITLE || name.length > MAX_TITLE) found.title = 'provider.photos.errors.title';
    if (!systemId) found.system = 'web.onboarding.portfolio.systemRequired';
    if (!jobDateOk(jobDate, today)) found.date = 'web.onboarding.portfolio.dateInvalid';
    const live = [...uploadsOf(beforeGroup), ...uploadsOf(afterGroup)].filter((u) => u.state.phase !== 'failed');
    if (live.length === 0) found.photos = 'provider.photos.errors.noPhotos';
    else if (uploadsOf(afterGroup).every((u) => u.state.phase === 'failed')) found.photos = 'provider.photos.errors.noAfter';
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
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
      const [b, a] = await Promise.all([ready(beforeGroup), ready(afterGroup)]);
      if (!b || !a) return setErrors({ photos: 'provider.photos.errors.photoFailed' });
      // 2. The private item (PRV-OQ-06: never public from here).
      let item: PortfolioItem;
      try {
        item = await api.api('provider.portfolio_create', {
          path: { org_id: orgId },
          body: {
            title: name,
            content_locale: locale === 'fa' ? 'fa' : 'en',
            service_system_node_id: systemId,
            ...(jobDate ? { job_date: jobDate } : {}),
            visibility: 'private',
          },
        });
      } catch (err) {
        if (err instanceof ApiProblem && err.fields.length) {
          const at = (p: string) => err.fields.some((x) => x.pointer.startsWith(p));
          const fields: JobErrors = {
            ...(at('/title') ? { title: 'provider.photos.errors.title' as const } : {}),
            ...(at('/service_') ? { system: 'web.onboarding.portfolio.systemRequired' as const } : {}),
            ...(at('/job_date') ? { date: 'web.onboarding.portfolio.dateInvalid' as const } : {}),
          };
          if (Object.keys(fields).length) return setErrors(fields);
        }
        console.warn('portfolio item not saved', err);
        return setFailed(
          t(
            err instanceof ApiProblem && err.status === 403
              ? 'provider.photos.errors.forbidden'
              : err instanceof ApiProblem && err.code === 'NETWORK'
                ? 'provider.photos.errors.offline'
                : 'provider.photos.errors.failed',
          ),
        );
      }
      // 3. The photos as Before/After pairs.
      let missed = 0;
      for (const p of pairPhotos(b, a)) {
        await api.api('media.attach', { body: { ...p, attached_to: { type: 'portfolio_item', id: item.id } } }).catch((e: unknown) => {
          console.warn('photo not attached', e);
          missed++;
        });
      }
      releaseGroup(beforeGroup);
      releaseGroup(afterGroup);
      reset();
      setSaved(missed ? t('provider.photos.attachFailed', { count: missed }) : t('web.onboarding.portfolio.saved', { title: name }));
      void queryClient.invalidateQueries({ queryKey: apiQueryKey('provider.portfolio_list') });
    } finally {
      setBusy(false);
    }
  };

  const clear = () => {
    discardGroup(beforeGroup);
    discardGroup(afterGroup);
    reset();
    setFailed(null);
  };

  const total = before.length + after.length;
  return (
    <form
      className="cpw-onb-form cpw-onb-card"
      noValidate
      aria-labelledby="onb-add-job"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 id="onb-add-job" className="cpw-onb-section-title">
        {t('web.onboarding.portfolio.add')}
      </h2>
      <TextField
        label={t('provider.photos.titleLabel')}
        hint={t('web.onboarding.portfolio.titleHint')}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={MAX_TITLE}
        error={errors.title ? t(errors.title) : undefined}
      />
      <div className="cpw-onb-pair">
        <SelectField
          label={t('provider.photos.system')}
          value={systemId}
          onChange={setSystemId}
          placeholder={systems.isError ? t('web.onboarding.portfolio.systemsError') : t('web.onboarding.portfolio.systemPick')}
          options={(systems.data ?? []).map((n) => ({ value: n.id, label: n.name.text }))}
          error={errors.system ? t(errors.system) : undefined}
        />
        <TextField
          label={t('web.onboarding.portfolio.date')}
          type="date"
          max={today}
          value={jobDate}
          onChange={(e) => setJobDate(e.target.value)}
          error={errors.date ? t(errors.date) : undefined}
        />
      </div>
      <UploadZone
        group={beforeGroup}
        purpose="portfolio"
        organizationId={orgId}
        resize
        paste={false}
        max={MAX_JOB_PHOTOS - after.length}
        label={t('provider.photos.before')}
        hint={t('provider.photos.beforeHint')}
      />
      <UploadZone
        group={afterGroup}
        purpose="portfolio"
        organizationId={orgId}
        resize
        paste={false}
        max={MAX_JOB_PHOTOS - before.length}
        label={t('provider.photos.after')}
        hint={t('provider.photos.afterHint')}
      />
      <p className="cpw-text-caption m-0">{t('provider.photos.limit', { count: MAX_JOB_PHOTOS })}</p>
      {errors.photos ? (
        <p className="cpw-error-text m-0" role="alert">
          {t(errors.photos)}
        </p>
      ) : null}
      {failed ? (
        <p className="cpw-error-text m-0" role="alert">
          {failed}
        </p>
      ) : null}
      {saved ? (
        <p className="cpw-text-caption m-0" role="status">
          {saved}
        </p>
      ) : null}
      <div className="cpw-onb-actions">
        <Button type="submit" icon="plus" loading={busy}>
          {t('web.onboarding.portfolio.saveJob')}
        </Button>
        {total > 0 || title ? (
          <Button type="button" variant="ghost" disabled={busy} onClick={clear}>
            {t('web.onboarding.portfolio.clear')}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** A native select in the design system's field (the app has no SelectField yet). */
function SelectField({
  label,
  value,
  onChange,
  options,
  placeholder,
  error,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: readonly { value: string; label: string }[];
  placeholder: string;
  error?: string;
}) {
  const id = `cpw-sel${useId()}`;
  return (
    <div className={cx('cp-field', !!error && 'is-error')}>
      <label className="cp-field-label" htmlFor={id}>
        {label}
      </label>
      <div className="cp-field-box">
        <select
          id={id}
          className="cp-field-input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-d` : undefined}
        >
          <option value="">{placeholder}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
      {error ? (
        <p id={`${id}-d`} className="cp-field-hint">
          <Icon name="alert" size={16} />
          {error}
        </p>
      ) : null}
    </div>
  );
}
