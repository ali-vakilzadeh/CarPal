'use client';
// Certifications of the profile editor (provider plan PP7.T2; Docs/11 Ch.4 "Certification"; Docs/40 §8.2). The list shows
// each certificate with the review status the server returns (provider.certifications_list): a new one waits for
// CarPal's review, and only a verified one shows on the public profile and counts as evidence (Doc 54 §1.1). The owner or
// a manager (P+) adds one, with an optional photo or PDF of it (purpose certification_document, private), and removes
// one. Changing a certificate is not offered: a changed document or number would only send it back to review, so the
// owner removes it and adds the right one.
import type { Certification } from '@carpal/api-contracts';
import { StateBlock } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Badge } from '@/components/ds/badge';
import { Button } from '@/components/ds/button';
import { Chip } from '@/components/ds/chip';
import { TextField } from '@/components/ds/text-field';
import { UploadZone, discardGroup, releaseGroup, uploadsOf, whenReady } from '@/features/media';
import { ApiProblem } from '@/lib/api/problem';
import { apiQueryKey, useApiClient, useApiQuery } from '@/lib/api/query';
import { uuidv7 } from '@/lib/api/uuid';
import { useFormat } from '@/lib/format/client';
import { todayIso } from '@/lib/format/jalali';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import {
  CERT_NUMBER_MAX,
  CERT_TEXT_MAX,
  CERT_TYPES,
  EMPTY_CERT,
  certBadge,
  certErrorsOf,
  certWrite,
  type CertErrors,
  type CertForm,
} from './model';

/** A just-scanned file can still answer MEDIA_NOT_READY once: wait this long and send again. */
export const NOT_READY_WAIT_MS = 2_000;
const LIST = { limit: 50 } as const;

export function CertificationsPanel({ orgId, canEdit, timeZone }: { orgId: string; canEdit: boolean; timeZone: string }) {
  const t = useT();
  const list = useApiQuery('provider.certifications_list', { path: { org_id: orgId }, query: LIST });
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);

  return (
    <div className="cpw-onb-form" data-testid="certifications">
      <p className="cpw-text-caption m-0">{t('web.profile.cert.intro')}</p>
      {/* Always mounted, so screen readers announce the message when it fills. */}
      <p ref={status} className="cpw-text-caption cpw-prof-status m-0" role="status" tabIndex={-1}>
        {added ? t('web.profile.cert.added') : null}
      </p>
      {!list.data ? (
        list.isError ? (
          <StateBlock
            kind="error"
            headingLevel={2}
            title={t('web.profile.cert.loadError')}
            action={<Button onClick={() => void list.refetch()}>{t('common.actions.retry')}</Button>}
          />
        ) : (
          <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.profile.tabs.certifications')} />
        )
      ) : list.data.items.length ? (
        <ul className="cpw-onb-jobs" aria-label={t('web.profile.tabs.certifications')}>
          {list.data.items.map((c) => (
            <CertificationRow key={c.id} orgId={orgId} cert={c} canEdit={canEdit} />
          ))}
        </ul>
      ) : (
        <p className="m-0">{t('web.profile.cert.empty')}</p>
      )}
      {canEdit ? (
        adding ? (
          <AddCertification
            orgId={orgId}
            timeZone={timeZone}
            onClose={(done) => {
              setAdding(false);
              setAdded(done);
              // The form and its button go: keep the focus on the message.
              if (done) requestAnimationFrame(() => status.current?.focus());
            }}
          />
        ) : (
          <div>
            <Button
              variant="secondary"
              icon="plus"
              onClick={() => {
                setAdded(false);
                setAdding(true);
              }}
            >
              {t('web.profile.cert.add')}
            </Button>
          </div>
        )
      ) : (
        <p className="cpw-text-caption m-0">{t('web.profile.cert.askOwner')}</p>
      )}
    </div>
  );
}

function CertificationRow({ orgId, cert, canEdit }: { orgId: string; cert: Certification; canEdit: boolean }) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [failed, setFailed] = useState(false);
  const badge = certBadge(cert);
  const dates = [
    cert.issued_at ? t('web.profile.cert.issuedOn', { date: f.calendarDate(cert.issued_at) }) : null,
    cert.expires_at ? t('web.profile.cert.expiresOn', { date: f.calendarDate(cert.expires_at) }) : null,
  ].filter(Boolean);

  const remove = async () => {
    setRemoving(true);
    setFailed(false);
    try {
      await api.api('provider.certification_delete', { path: { org_id: orgId, certification_id: cert.id } });
      await queryClient.invalidateQueries({ queryKey: apiQueryKey('provider.certifications_list') });
    } catch (err) {
      console.warn('certification not removed', err);
      setFailed(true);
      setRemoving(false);
    }
  };

  return (
    <li className="cpw-onb-job" data-testid="certification">
      <span className="cpw-onb-job-body">
        <strong>
          <bdi>{cert.name}</bdi>
        </strong>{' '}
        <Badge tone={badge.tone}>{t(`web.profile.cert.status.${badge.key}` as MessageKey)}</Badge>
        <br />
        <span className="cpw-text-caption">
          {t(`web.profile.cert.types.${cert.certification_type}` as MessageKey)} · <bdi>{cert.issuer}</bdi>
          {dates.length ? ` · ${dates.join(' · ')}` : ''}
          {cert.document_media_asset_id ? ` · ${t('web.profile.cert.withDocument')}` : ''}
        </span>
        {failed ? (
          <span className="cpw-error-text" role="alert">
            {' '}
            {t('web.profile.cert.removeFailed')}
          </span>
        ) : null}
      </span>
      {canEdit ? (
        confirm ? (
          <span className="cpw-onb-actions">
            <Button size="sm" variant="danger" loading={removing} onClick={() => void remove()}>
              {t('web.profile.cert.removeConfirm')}
            </Button>
            <Button size="sm" variant="ghost" disabled={removing} onClick={() => setConfirm(false)}>
              {t('common.actions.cancel')}
            </Button>
          </span>
        ) : (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setConfirm(true)}
            aria-label={t('web.profile.cert.removeNamed', { name: cert.name })}
          >
            {t('web.profile.cert.remove')}
          </Button>
        )
      ) : null}
    </li>
  );
}

/**
 * The server refused the body and stored that answer under the key: the next attempt needs a new key.
 * A lost answer (network failure is status 0), a 5xx, a timeout, rate limiting or a request still in
 * progress keep the key, so resending cannot add the certificate twice.
 */
function refused(err: unknown): boolean {
  return (
    err instanceof ApiProblem &&
    err.status >= 400 &&
    err.status < 500 &&
    err.status !== 408 &&
    err.status !== 429 &&
    err.code !== 'IDEMPOTENCY_IN_PROGRESS'
  );
}

function AddCertification({ orgId, timeZone, onClose }: { orgId: string; timeZone: string; onClose: (added: boolean) => void }) {
  const t = useT();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const group = `certification:${orgId}`;
  const [form, setForm] = useState<CertForm>(EMPTY_CERT);
  const [errors, setErrors] = useState<CertErrors>({});
  const [failed, setFailed] = useState<MessageKey | null>(null);
  const [saving, setSaving] = useState(false);
  // One key per attempt. It is kept to resend after a lost answer (network, 5xx, 408, 429,
  // IDEMPOTENCY_IN_PROGRESS) and after IDEMPOTENCY_KEY_REUSED, so the form cannot add the certificate
  // twice. Any other 4xx refused the body and created nothing; the server stores that answer under the
  // key, so the next attempt needs a new key.
  const [key, setKey] = useState(() => uuidv7());
  const set = (patch: Partial<CertForm>) => setForm((v) => ({ ...v, ...patch }));

  /** The chosen document once scanned: its id, null without one, or false when its upload failed. */
  const document = async (): Promise<string | null | false> => {
    const items = uploadsOf(group);
    const item = items.filter((u) => u.state.phase !== 'failed').at(-1);
    if (!item) return items.length ? false : null;
    const asset = await whenReady(item.id);
    return asset ? asset.id : false;
  };

  const submit = async () => {
    setFailed(null);
    // The server checks the issue date against the UTC date: take the earlier of the two days.
    const zoned = todayIso(timeZone);
    const utc = new Date().toISOString().slice(0, 10);
    const checked = certWrite(form, zoned < utc ? zoned : utc, null);
    if ('errors' in checked) return setErrors(checked.errors);
    setErrors({});
    setSaving(true);
    try {
      const doc = await document();
      if (doc === false) return setFailed('web.profile.cert.uploadFailed');
      const body = doc ? { ...checked.body, document_media_asset_id: doc } : checked.body;
      const create = (idempotencyKey: string) =>
        api.api('provider.certification_create', { path: { org_id: orgId }, body, idempotencyKey });
      await create(key).catch(async (err: unknown) => {
        if (!(err instanceof ApiProblem && err.code === 'MEDIA_NOT_READY')) throw err;
        await new Promise((r) => setTimeout(r, NOT_READY_WAIT_MS));
        // The refusal created nothing, so the retry needs its own key; remembered, so a click after a lost
        // answer to the retry resends that same key.
        const retry = uuidv7();
        setKey(retry);
        await create(retry);
      });
      releaseGroup(group);
      await queryClient.invalidateQueries({ queryKey: apiQueryKey('provider.certifications_list') });
      onClose(true);
    } catch (err) {
      console.warn('certification not added', err);
      if (err instanceof ApiProblem && err.code === 'IDEMPOTENCY_KEY_REUSED') {
        // The key already carries another body, and that one may have been added (its answer lost):
        // keep the key, so this form cannot add it twice, and show the list as the server has it.
        void queryClient.invalidateQueries({ queryKey: apiQueryKey('provider.certifications_list') });
        return setFailed('web.profile.cert.maybeAdded');
      }
      if (refused(err)) setKey(uuidv7());
      // A lost answer may still have added it: read the list again so it shows.
      else void queryClient.invalidateQueries({ queryKey: apiQueryKey('provider.certifications_list') });
      if (err instanceof ApiProblem && err.fields.length) setErrors(certErrorsOf(err.fields.map((x) => x.pointer)));
      setFailed(err instanceof ApiProblem && err.code === 'MEDIA_NOT_READY' ? 'web.profile.cert.notReady' : 'web.profile.cert.notAdded');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="cpw-onb-card cpw-onb-form"
      noValidate
      aria-labelledby="prof-cert-add"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 id="prof-cert-add" className="cpw-onb-section-title">
        {t('web.profile.cert.addTitle')}
      </h2>
      <fieldset className="cpw-fieldset">
        <legend className="cp-field-label">{t('web.profile.cert.type')}</legend>
        <div className="cpw-chips">
          {CERT_TYPES.map((k) => (
            <Chip key={k} selected={form.type === k} onClick={() => set({ type: k })}>
              {t(`web.profile.cert.types.${k}` as MessageKey)}
            </Chip>
          ))}
        </div>
      </fieldset>
      <TextField
        label={t('web.profile.cert.name')}
        hint={t('web.profile.cert.nameHint')}
        value={form.name}
        maxLength={CERT_TEXT_MAX}
        onChange={(e) => set({ name: e.target.value })}
        error={errors.name ? t(errors.name) : undefined}
      />
      <TextField
        label={t('web.profile.cert.issuer')}
        hint={t('web.profile.cert.issuerHint')}
        value={form.issuer}
        maxLength={CERT_TEXT_MAX}
        onChange={(e) => set({ issuer: e.target.value })}
        error={errors.issuer ? t(errors.issuer) : undefined}
      />
      <TextField
        label={t('web.profile.cert.number')}
        value={form.number}
        maxLength={CERT_NUMBER_MAX}
        dir="ltr"
        onChange={(e) => set({ number: e.target.value })}
        error={errors.number ? t(errors.number) : undefined}
      />
      <div className="cpw-onb-pair">
        <TextField
          type="date"
          label={t('web.profile.cert.issued')}
          value={form.issued}
          onChange={(e) => set({ issued: e.target.value })}
          error={errors.issued ? t(errors.issued) : undefined}
        />
        <TextField
          type="date"
          label={t('web.profile.cert.expires')}
          value={form.expires}
          onChange={(e) => set({ expires: e.target.value })}
          error={errors.expires ? t(errors.expires) : undefined}
        />
      </div>
      <UploadZone
        group={group}
        purpose="certification_document"
        organizationId={orgId}
        multiple={false}
        paste={false}
        max={1}
        label={t('web.profile.cert.document')}
        hint={t('web.profile.cert.documentHint')}
      />
      <p className="cpw-error-text m-0" role="alert">
        {failed ? t(failed) : null}
      </p>
      <div className="cpw-onb-actions">
        <Button type="submit" variant="primary" loading={saving}>
          {t('web.profile.cert.save')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={saving}
          onClick={() => {
            discardGroup(group);
            onClose(false);
          }}
        >
          {t('common.actions.cancel')}
        </Button>
      </div>
    </form>
  );
}
