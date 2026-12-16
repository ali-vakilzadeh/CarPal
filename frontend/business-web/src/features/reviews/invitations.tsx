'use client';
// The Invitations tab of the reviews page (PP10.T1; P-REV-05): the review invitations of this business with their
// status, and cancelling one that still waits (P+). CarPal sends an invitation by itself after a finished appointment or part inquiry, one
// per visit. Inviting a past customer by e-mail needs a job log entry (review_invitations.send takes a contact only
// with one), which comes with the job log (PX1); until then the tab says so and offers no form.
import type { ReviewInvitation } from '@carpal/api-contracts';
import { StatusChip } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ds/button';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { INVITATION_TONE, isWaiting } from './follow-up-model';

export function InvitationRow({ i, orgId, canCancel }: { i: ReviewInvitation; orgId: string; canCancel: boolean }) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const cancel = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.api('review_invitations.cancel', { path: { org_id: orgId, invitation_id: i.id } });
    } catch (err) {
      const p = err instanceof ApiProblem ? err : null;
      setError(
        p?.code === 'INVALID_TRANSITION' || p?.status === 404
          ? 'web.reviews.invitations.cancelLate'
          : 'web.reviews.invitations.cancelFailed',
      );
    } finally {
      setBusy(false);
      setConfirm(false);
      void queryClient.invalidateQueries({ queryKey: ['review_invitations.org_list'] });
    }
  };

  const facts = [
    t(`web.reviews.invitations.visit.${i.visit.type}`),
    t(`web.reviews.invitations.channel.${i.channel}`),
    i.sent_at ? t('web.reviews.invitations.sentOn', { date: f.date(i.sent_at, 'dateShort') }) : null,
    isWaiting(i.status) && i.expires_at ? t('web.reviews.invitations.until', { date: f.date(i.expires_at, 'dateShort') }) : null,
  ].filter(Boolean);
  return (
    <div className="cpw-rev-approval">
      <div className="cpw-stack-xs cpw-rev-approval-body">
        <span className="cpw-badges">
          <bdi className="cpw-label">{i.invited_display ?? t('web.reviews.invitations.customer')}</bdi>
          <StatusChip label={t(`web.reviews.invitations.status.${i.status}`)} tone={INVITATION_TONE[i.status]} />
        </span>
        <span className="cpw-caption">{facts.join(' · ')}</span>
        {error ? (
          <p className="cpw-error" role="alert">
            {t(error)}
          </p>
        ) : null}
        {canCancel && isWaiting(i.status) ? (
          confirm ? (
            <div className="cpw-inline-buttons">
              <Button size="sm" variant="danger" loading={busy} onClick={() => void cancel()}>
                {t('web.reviews.invitations.cancelYes')}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(false)}>
                {t('web.reviews.invitations.keep')}
              </Button>
            </div>
          ) : (
            <div>
              <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
                {t('web.reviews.invitations.cancel')}
              </Button>
            </div>
          )
        ) : null}
      </div>
    </div>
  );
}
