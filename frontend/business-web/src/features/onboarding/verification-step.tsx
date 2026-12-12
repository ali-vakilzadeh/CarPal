'use client';
// P-ONB-07 "Verify your business" in the Web UI (provider plan PP4.T3; Docs/11 Ch.2). Optional: one photo or PDF of
// the business licence (purpose verification_document, owned by the business), sent as a business_identity check
// (org.verification_submit). The owner can publish while CarPal checks (PRV-DI-02): nothing here blocks the next step.
// A licence sent before (here or in CarPal Workshop) is shown instead of the upload while it waits or once accepted;
// after a refusal the owner can send a new one. A phone call-back to check the business is not part of this step (NX-02).
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { UploadZone, discardGroup, releaseGroup, uploadsOf, whenReady } from '@/features/media';
import { ApiProblem } from '@/lib/api/problem';
import { apiQueryKey, useApiClient, useApiQuery } from '@/lib/api/query';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { licenceCheck } from './model';
import { StepActions, StepFailed, type SetupData, type StepDone } from './onboarding';

const LIST = { limit: 50 } as const;
/** A just-scanned file can still answer MEDIA_NOT_READY once: wait this long and send again. */
export const NOT_READY_WAIT_MS = 2_000;

export default function VerificationStep({ orgId, onDone }: { orgId: string; data: SetupData; onDone: StepDone }) {
  const t = useT();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const path = { org_id: orgId };
  const rows = useApiQuery('org.verifications_list', { path, query: LIST });
  const sent = licenceCheck(rows.data?.items ?? []);
  const waiting = sent?.status === 'pending' || sent?.status === 'verified';
  const group = `verification:${orgId}`;
  const [saving, setSaving] = useState<'next' | 'later' | null>(null);
  const [failed, setFailed] = useState<MessageKey | null>(null);

  /** Sends the chosen licence; true when it was sent (or was already waiting for a check). */
  const send = async (): Promise<boolean> => {
    const live = uploadsOf(group).filter((u) => u.state.phase !== 'failed');
    const item = live.at(-1);
    if (!item) {
      // Nothing chosen, or only a failed upload: go on without a licence.
      discardGroup(group);
      return true;
    }
    const asset = await whenReady(item.id);
    if (!asset) {
      setFailed('web.onboarding.verification.uploadFailed');
      return false;
    }
    const submit = () =>
      api.api('org.verification_submit', {
        path,
        body: { verification_type: 'business_identity', submitted_document_ids: [asset.id] },
      });
    try {
      await submit().catch(async (err: unknown) => {
        if (!(err instanceof ApiProblem && err.code === 'MEDIA_NOT_READY')) throw err;
        await new Promise((r) => setTimeout(r, NOT_READY_WAIT_MS));
        await submit();
      });
      releaseGroup(group);
    } catch (err) {
      // A check of the same kind already waits: this licence is not needed.
      if (err instanceof ApiProblem && err.code === 'DUPLICATE') discardGroup(group);
      else {
        console.warn('licence not sent', err);
        setFailed(
          err instanceof ApiProblem && err.code === 'MEDIA_NOT_READY'
            ? 'web.onboarding.verification.notReady'
            : 'web.onboarding.verification.notSent',
        );
        return false;
      }
    }
    void queryClient.invalidateQueries({ queryKey: apiQueryKey('org.verifications_list') });
    return true;
  };

  const finish = async (later: boolean) => {
    setFailed(null);
    setSaving(later ? 'later' : 'next');
    try {
      if (waiting || (await send())) await onDone({}, { later });
    } finally {
      setSaving(null);
    }
  };

  return (
    <form
      className="cpw-onb-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void finish(false);
      }}
    >
      <Banner tone="info" icon="info" title={t('web.onboarding.verification.introTitle')} text={t('web.onboarding.verification.intro')} />
      {rows.isPending ? (
        <p className="cpw-text-caption m-0" role="status">
          {t('web.onboarding.verification.checking')}
        </p>
      ) : sent?.status === 'verified' ? (
        <Banner
          tone="success"
          icon="check"
          title={t('web.onboarding.verification.verifiedTitle')}
          text={t('web.onboarding.verification.verified')}
        />
      ) : sent?.status === 'pending' ? (
        <Banner
          tone="info"
          icon="clock"
          title={t('web.onboarding.verification.pendingTitle')}
          text={t('web.onboarding.verification.pending')}
        />
      ) : (
        <>
          {sent?.status === 'rejected' ? (
            <Banner
              tone="warn"
              icon="alert"
              title={t('web.onboarding.verification.rejectedTitle')}
              text={sent.rejection_reason ?? t('web.onboarding.verification.rejected')}
            />
          ) : null}
          <UploadZone
            group={group}
            purpose="verification_document"
            organizationId={orgId}
            multiple={false}
            paste={false}
            max={1}
            label={t('web.onboarding.verification.add')}
            hint={t('web.onboarding.verification.hint')}
          />
        </>
      )}
      <StepFailed message={failed} />
      <StepActions saving={saving} onLater={() => void finish(true)}>
        {t('provider.onboarding.next')}
      </StepActions>
    </form>
  );
}
