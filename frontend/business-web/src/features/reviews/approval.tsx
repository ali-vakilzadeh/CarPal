'use client';
// The chosen approval request of the provider Web UI (PP9.T2; P-REV-04; Docs/11 Ch.8), in the pane of the reviews
// page. Copied from pwa/src/features/provider/approval.tsx (PW5.T4): "Do you recognise this customer?" with the
// author's display name, the date and the kind of work only. The review's rating and text are never read here (no
// reviews.org_get), so nothing can be edited or answered at this step. It shows the days left, the rules (a low rating
// is never a reason to say no; no answer in 7 days counts as no objection), an optional note for CarPal and the
// answers the contract allows: confirmed and rejected (no "Not sure": the contract has no such value, RF-14).
// The approval comes from the inbox list when it holds it (`known`); a deep link (?t=approvals&a=<review id>) pages
// review_approvals.list for it (PRV-BR-15 fallback). Not found, or a second answer (404, INVALID_TRANSITION), says
// "Already answered or no longer waiting". P+ only: the page never opens this pane for staff. A no opens a dispute that
// CarPal decides (review_approval_objection), so its result links to the Disputes tab (PP10).
import type { ReviewApprovalView } from '@carpal/api-contracts';
import { ApprovalCard, StateBlock } from '@carpal/business-ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button, buttonClass } from '@/components/ds/button';
import { TextField } from '@/components/ds/text-field';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { LIMIT, MAX_APPROVAL_NOTE, approvalBody, approvalVehicle, approvalWork, daysLeft, findApproval } from './reviews-model';

type Answer = 'confirmed' | 'rejected';

/** Notes typed but not sent, by review: kept by the page while another approval is open. */
export type KeptNotes = Map<string, string>;

export function ApprovalPane({
  orgId,
  reviewId,
  known,
  listHref,
  disputesHref,
  kept,
}: {
  orgId: string;
  reviewId: string;
  /** The approval as the inbox list holds it; without it the pane looks it up. */
  known: ReviewApprovalView | null;
  /** The approvals tab with nothing chosen, for "Back to approvals". */
  listHref: string;
  /** The Disputes tab, where a no is followed. */
  disputesHref: string;
  kept: KeptNotes;
}) {
  const t = useT();
  const api = useApiClient();
  // Kept once seen: answering refreshes the list, which then no longer holds it, and the answer must stay on screen.
  const [seen, setSeen] = useState(known);
  if (known && known !== seen) setSeen(known);
  const q = useQuery({
    queryKey: ['provider.approval', orgId, reviewId],
    queryFn: () =>
      findApproval(
        (cursor) => api.api('review_approvals.list', { path: { org_id: orgId }, query: { limit: LIMIT, ...(cursor ? { cursor } : {}) } }),
        reviewId,
      ),
    enabled: !seen,
    staleTime: 30_000,
    retry: false,
  });
  // Also when it was looked up: the answer drops that lookup, and the pane must not fall back to it.
  if (!seen && q.data) setSeen(q.data);
  const a = seen ?? q.data;
  return (
    <section className="cpw-req-detail" aria-label={t('provider.approval.title')} data-testid="approval-detail">
      {a ? (
        <Question key={a.review_id} a={a} orgId={orgId} listHref={listHref} disputesHref={disputesHref} kept={kept} />
      ) : q.isPending ? (
        <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.reviews.loadingOne')} />
      ) : q.isError ? (
        <StateBlock
          kind="error"
          headingLevel={2}
          title={t('provider.approval.loadError')}
          text={q.error instanceof ApiProblem && q.error.status === 403 ? t('provider.replies.approvals.staff') : undefined}
          action={<Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
        />
      ) : (
        <Gone listHref={listHref} />
      )}
    </section>
  );
}

function Gone({ listHref }: { listHref: string }) {
  const t = useT();
  return (
    <StateBlock
      kind="empty"
      headingLevel={2}
      title={t('provider.approval.gone.title')}
      text={t('provider.approval.gone.text')}
      action={
        <Link href={listHref} replace className={buttonClass({ variant: 'secondary' })}>
          <span className="cp-btn-label">{t('provider.approval.gone.action')}</span>
        </Link>
      }
    />
  );
}

function Question({
  a,
  orgId,
  listHref,
  disputesHref,
  kept,
}: {
  a: ReviewApprovalView;
  orgId: string;
  listHref: string;
  disputesHref: string;
  kept: KeptNotes;
}) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [now] = useState(() => Date.now());
  const keptKey = `${orgId}:${a.review_id}`;
  const [note, setNote] = useState(() => kept.get(keptKey) ?? '');
  const resultRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<Answer | null>(null);
  const [done, setDone] = useState<Answer | 'gone' | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const left = daysLeft(a.due_at, now);
  const work = approvalWork(a.visit_context);

  // The answer buttons are gone then: the result takes the focus.
  useEffect(() => {
    if (done) resultRef.current?.focus();
  }, [done]);

  /** Answered, here or elsewhere: the note and the looked-up approval are of no use any more. */
  const finish = (how: Answer | 'gone') => {
    setDone(how);
    kept.delete(keptKey);
    queryClient.removeQueries({ queryKey: ['provider.approval', orgId, a.review_id] });
  };

  const answer = async (value: Answer) => {
    setBusy(value);
    setError(null);
    try {
      await api.api('review_approvals.answer', { path: { org_id: orgId, review_id: a.review_id }, body: approvalBody(value, note) });
      finish(value);
    } catch (err) {
      if (err instanceof ApiProblem && (err.status === 404 || err.code === 'INVALID_TRANSITION')) finish('gone');
      else if (err instanceof ApiProblem && err.status === 403) setError('provider.approval.errors.forbidden');
      else if (err instanceof ApiProblem && err.code === 'NETWORK') setError('provider.approval.errors.offline');
      else setError('provider.approval.errors.failed');
    } finally {
      setBusy(null);
      // The inbox list, its count and the dashboard's Replies tile.
      void queryClient.invalidateQueries({ queryKey: ['review_approvals.list'] });
      if (value === 'rejected') void queryClient.invalidateQueries({ queryKey: ['disputes.mine_list'] });
    }
  };

  const result = (
    <div role="status" ref={resultRef} tabIndex={-1}>
      {done === 'gone' ? (
        <Gone listHref={listHref} />
      ) : done ? (
        <div className="cpw-stack-sm" data-testid="approval-done">
          <Banner tone="success" icon="check" title={t('provider.approval.title')} text={t(`provider.approval.done.${done}`)} />
          {done === 'rejected' ? (
            <p>
              <Link href={disputesHref} className="cpw-link">
                {t('web.reviews.disputes.followNo')}
              </Link>
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
  // The status region stays in place, so the result is announced.
  return (
    <>
      {result}
      {done ? null : (
        <>
          <p className="cpw-label" data-testid="days-left">
            {t('provider.approval.title')} · {left > 0 ? t('provider.approval.daysLeft', { count: left }) : t('provider.approval.lastDay')}
          </p>
          <ApprovalCard
            headingLevel={2}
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
              onChange={(e) => {
                setNote(e.target.value);
                kept.set(keptKey, e.target.value);
              }}
            />
            <p className="cpw-caption">{t('provider.approval.noHint')}</p>
            {error ? (
              <p className="cpw-error" role="alert">
                {t(error)}
              </p>
            ) : null}
          </ApprovalCard>
        </>
      )}
    </>
  );
}
