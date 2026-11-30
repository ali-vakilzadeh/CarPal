'use client';
// PW-RPL-04 Approval request (provider plan PW5.T4, T5; mirrors P-REV-04; Docs/11 Ch.8) at
// /<locale>/provider/replies/approvals/<review id> (review.approval_needed and its reminders open it): "Do you
// recognise this customer?" with the author's display name, the date and the kind of work only — the review's rating
// and text are never read here (no reviews.org_get), so nothing can be edited or answered at this step —, the days
// left, the rules (a low rating is never a reason to say no; no answer in 7 days counts as no objection), an optional
// note for CarPal and the answers the contract allows: confirmed and rejected (no "Not sure": the contract has no such
// value, RF-14). The approval is found by paging review_approvals.list (PRV-BR-15 fallback); not found, or a second
// answer (404, INVALID_TRANSITION), says "Already answered or no longer waiting". P+ only: staff are told to ask the
// owner and nothing is read.
import type { ReviewApprovalView } from '@carpal/api-contracts';
import { ApprovalCard, StateBlock } from '@carpal/business-ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button, buttonClass } from '@/components/ds/button';
import { Icon } from '@/components/ds/icon';
import { TextField } from '@/components/ds/text-field';
import { SkeletonCard } from '@/components/shell/skeleton';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { useActiveBusiness } from './context';
import { isPlus, workshopPath } from './model';
import { LIMIT, MAX_APPROVAL_NOTE, approvalBody, approvalVehicle, approvalWork, daysLeft, findApproval } from './replies-model';

type Answer = 'confirmed' | 'rejected';

export function WorkshopApproval({ reviewId }: { reviewId: string }) {
  const t = useT();
  const locale = useLocale();
  const business = useActiveBusiness();
  const plus = isPlus(business);
  const back = (
    <Link href={workshopPath(locale, 'replies?t=approvals')} className="pwa-link pwa-ws-back">
      <Icon name="back" size={20} /> {t('provider.approval.back')}
    </Link>
  );
  return (
    <div className="pwa-ws-page">
      {back}
      {plus ? (
        <Approval reviewId={reviewId} orgId={business.orgId} />
      ) : (
        <StateBlock kind="empty" headingLevel={2} title={t('provider.replies.approvals.staff')} />
      )}
    </div>
  );
}

function Approval({ reviewId, orgId }: { reviewId: string; orgId: string }) {
  const t = useT();
  const api = useApiClient();
  const q = useQuery({
    queryKey: ['provider.approval', orgId, reviewId],
    queryFn: () =>
      findApproval(
        (cursor) => api.api('review_approvals.list', { path: { org_id: orgId }, query: { limit: LIMIT, ...(cursor ? { cursor } : {}) } }),
        reviewId,
      ),
    staleTime: 30_000,
    retry: false,
  });
  if (q.isPending) return <SkeletonCard lines={5} />;
  if (q.isError)
    return (
      <StateBlock
        kind="error"
        headingLevel={2}
        title={t('provider.approval.loadError')}
        text={q.error instanceof ApiProblem && q.error.status === 403 ? t('provider.replies.approvals.staff') : undefined}
        action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
      />
    );
  if (!q.data) return <Gone />;
  return <Question a={q.data} orgId={orgId} />;
}

function Gone() {
  const t = useT();
  const locale = useLocale();
  return (
    <StateBlock
      kind="empty"
      headingLevel={2}
      title={t('provider.approval.gone.title')}
      text={t('provider.approval.gone.text')}
      action={
        <Link href={workshopPath(locale, 'replies?t=approvals')} className={buttonClass({ variant: 'secondary' })}>
          <span className="cp-btn-label">{t('provider.approval.gone.action')}</span>
        </Link>
      }
    />
  );
}

function Question({ a, orgId }: { a: ReviewApprovalView; orgId: string }) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [now] = useState(() => Date.now());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<Answer | null>(null);
  const [done, setDone] = useState<Answer | 'gone' | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const left = daysLeft(a.due_at, now);
  const work = approvalWork(a.visit_context);

  const answer = async (value: Answer) => {
    setBusy(value);
    setError(null);
    try {
      await api.api('review_approvals.answer', { path: { org_id: orgId, review_id: a.review_id }, body: approvalBody(value, note) });
      setDone(value);
    } catch (err) {
      if (err instanceof ApiProblem && (err.status === 404 || err.code === 'INVALID_TRANSITION')) setDone('gone');
      else if (err instanceof ApiProblem && err.status === 403) setError('provider.approval.errors.forbidden');
      else if (err instanceof ApiProblem && err.code === 'NETWORK') setError('provider.approval.errors.offline');
      else setError('provider.approval.errors.failed');
    } finally {
      setBusy(null);
      void queryClient.invalidateQueries({ queryKey: ['review_approvals.list'] });
    }
  };

  if (done === 'gone') return <Gone />;
  if (done)
    return (
      <section className="pwa-stack-sm" data-testid="approval-done">
        <Banner tone="success" icon="check" title={t('provider.approval.title')} text={t(`provider.approval.done.${done}`)} />
      </section>
    );

  return (
    <>
      <p className="pwa-text-label m-0" data-testid="days-left">
        {t('provider.approval.title')} · {left > 0 ? t('provider.approval.daysLeft', { count: left }) : t('provider.approval.lastDay')}
      </p>
      <ApprovalCard
        question={t('provider.approval.question')}
        name={a.author_display_name}
        dateLine={t('provider.approval.written', { date: f.date(a.submitted_at, 'dateShort') })}
        work={work ? t('provider.approval.work', { work }) : undefined}
        vehicle={approvalVehicle(a.visit_context) ?? undefined}
        context={
          a.visit_context.service_date
            ? `${t('provider.approval.visit', { date: f.calendarDate(a.visit_context.service_date) })} · ${t('provider.approval.noAppointment')}`
            : t('provider.approval.noAppointment')
        }
        rules={[t('provider.approval.rules.hidden'), t('provider.approval.rules.rating'), t('provider.approval.rules.silence')]}
        answersLabel={t('provider.approval.answersLabel')}
        answers={[
          {
            key: 'confirmed',
            label: t('provider.approval.yes'),
            variant: 'primary',
            busy: busy === 'confirmed',
            disabled: busy !== null,
            onClick: () => void answer('confirmed'),
          },
          {
            key: 'rejected',
            label: t('provider.approval.no'),
            variant: 'secondary',
            busy: busy === 'rejected',
            disabled: busy !== null,
            onClick: () => void answer('rejected'),
          },
        ]}
      >
        <TextField
          multiline
          rows={3}
          label={t('provider.approval.note')}
          hint={t('provider.approval.noteHint')}
          value={note}
          maxLength={MAX_APPROVAL_NOTE}
          onChange={(e) => setNote(e.target.value)}
        />
        <p className="pwa-text-caption m-0">{t('provider.approval.noHint')}</p>
        {error ? (
          <p className="pwa-error-text m-0" role="alert">
            {t(error)}
          </p>
        ) : null}
      </ApprovalCard>
    </>
  );
}
