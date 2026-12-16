'use client';
// The Disputes tab of the reviews page (PP10.T3; Docs/11 Ch.8; Docs/40 disputes.*): the disputes this business raised
// (a flagged review, a mediation request, a refused approval) and, in the pane, the thread with CarPal. The other
// party's messages never appear: each side has its own thread. The thread is read by id, so a dispute raised about the
// business opens from a link too; no operation lists those. P+ only.
// A refused approval's review stays hidden (P-REV-04): the pane names the dispute without a link to the review, and
// does not offer to withdraw it, since only CarPal's decision on it settles that review. Other disputes are withdrawn
// by the person who raised them: disputes.get answers only them, so the button shows when it does.
import type { Dispute, DisputeThread } from '@carpal/api-contracts';
import { StateBlock, StatusChip } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { Icon } from '@/components/ds/icon';
import { TextField } from '@/components/ds/text-field';
import { UploadZone, releaseGroup, uploadsOf, whenReady } from '@/features/media';
import { refused, thumbOf } from '@/features/portfolio';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient, useApiQuery } from '@/lib/api/query';
import { uuidv7 } from '@/lib/api/uuid';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { MAX_ANSWER, MAX_EVIDENCE, disputeState, isOpenDispute, linkedReview, mayWithdraw } from './follow-up-model';

/** Answers typed but not sent, with the idempotency key of their attempt, by business and dispute. */
export type KeptAnswers = Map<string, { text: string; key: string }>;

export function DisputeRow({ d, href, selected }: { d: Dispute; href: string; selected: boolean }) {
  const t = useT();
  const f = useFormat();
  const state = disputeState(d);
  return (
    <Link
      href={href}
      className={selected ? 'cpw-rev-approval is-selected' : 'cpw-rev-approval'}
      aria-current={selected ? 'true' : undefined}
    >
      <span className="cpw-stack-xs cpw-rev-approval-body">
        <span className="cpw-badges">
          <span className="cpw-label">{t(`web.reviews.disputes.type.${d.dispute_type}`)}</span>
          <StatusChip label={t(state.status)} tone={state.tone} />
        </span>
        <span className="cpw-text cpw-rev-clamp" dir="auto">
          {d.reason}
        </span>
        <span className="cpw-caption">{t('web.reviews.disputes.raised', { date: f.date(d.created_at, 'dateShort') })}</span>
      </span>
      <Icon name="next" size={20} />
    </Link>
  );
}

export function DisputePane({
  orgId,
  disputeId,
  known,
  reviewHref,
  kept,
}: {
  orgId: string;
  disputeId: string;
  /** The dispute as the list holds it (its reason and outcome); null for one opened by a link. */
  known: Dispute | null;
  reviewHref: (reviewId: string) => string;
  kept: KeptAnswers;
}) {
  const t = useT();
  const f = useFormat();
  const q = useApiQuery(
    'disputes.messages_list',
    { path: { dispute_id: disputeId }, query: { organization_id: orgId } },
    { refetchOnWindowFocus: true, staleTime: 10_000 },
  );
  const thread = q.data;
  const raisedByMe = useApiQuery(
    'disputes.get',
    { path: { dispute_id: disputeId } },
    { enabled: thread?.side === 'raiser', staleTime: 10_000 },
  );

  if (!thread) {
    if (q.isPending) return <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.reviews.disputes.loading')} />;
    const missing = q.error instanceof ApiProblem && (q.error.status === 404 || q.error.status === 403);
    return (
      <StateBlock
        kind="error"
        headingLevel={2}
        title={t(missing ? 'states.notFound.title' : 'states.error.title')}
        text={t(missing ? 'states.notFound.text' : 'states.error.text')}
        action={missing ? undefined : <Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
      />
    );
  }
  const d = known ?? raisedByMe.data ?? null;
  const review = linkedReview(thread);
  const state = disputeState(thread);
  const colleagues = raisedByMe.error instanceof ApiProblem && raisedByMe.error.status === 404;
  return (
    <article className="cpw-req-detail" aria-labelledby="dispute-title" data-testid="dispute-detail">
      <header className="cpw-stack-xs">
        <h2 id="dispute-title" className="cpw-req-title">
          {t(`web.reviews.disputes.type.${thread.dispute_type}`)}
        </h2>
        <span className="cpw-badges">
          <StatusChip label={t(state.status)} tone={state.tone} />
          {d ? <span className="cpw-caption">{t('web.reviews.disputes.raised', { date: f.date(d.created_at, 'dateShort') })}</span> : null}
        </span>
        <p className="cpw-caption">{t(state.about)}</p>
        {thread.dispute_type === 'review_approval_objection' ? (
          isOpenDispute(thread.status) ? (
            <p className="cpw-caption">{t('web.reviews.disputes.hiddenReview')}</p>
          ) : null
        ) : review ? (
          <p>
            <Link href={reviewHref(review)} className="cpw-link">
              {t('web.reviews.disputes.openReview')}
            </Link>
          </p>
        ) : null}
      </header>

      {d?.reason ? (
        <section className="cpw-stack-xs" aria-labelledby="dispute-reason">
          <h3 id="dispute-reason" className="cpw-req-section-title">
            {t('web.reviews.disputes.reason')}
          </h3>
          <p className="cpw-text cpw-user-text" dir="auto">
            {d.reason}
          </p>
        </section>
      ) : null}
      {d?.resolution ? (
        <section className="cpw-stack-xs" aria-labelledby="dispute-outcome">
          <h3 id="dispute-outcome" className="cpw-req-section-title">
            {t('web.reviews.disputes.outcome')}
          </h3>
          <p className="cpw-text cpw-user-text" dir="auto">
            {d.resolution}
          </p>
        </section>
      ) : null}

      <Messages thread={thread} />
      {thread.can_reply ? <Answer thread={thread} orgId={orgId} kept={kept} reload={q.refetch} /> : null}
      {raisedByMe.data && mayWithdraw(thread) ? <Withdraw disputeId={disputeId} /> : null}
      {colleagues && mayWithdraw(thread) ? <p className="cpw-caption">{t('web.reviews.disputes.withdrawOther')}</p> : null}
    </article>
  );
}

function Messages({ thread }: { thread: DisputeThread }) {
  const t = useT();
  const f = useFormat();
  return (
    <section className="cpw-stack-sm" aria-labelledby="dispute-messages">
      <h3 id="dispute-messages" className="cpw-req-section-title">
        {t('web.reviews.disputes.messages')}
      </h3>
      {thread.items.length === 0 ? <p className="cpw-caption">{t('web.reviews.disputes.noMessages')}</p> : null}
      <ol className="cpw-rev-thread" data-testid="dispute-messages">
        {thread.items.map((m) => (
          <li key={m.id} className={m.author === 'staff' ? 'cpw-rev-message is-staff' : 'cpw-rev-message'}>
            <p className="cpw-caption">
              <bdi className="cpw-label">{m.author === 'staff' ? t('web.reviews.disputes.carpal') : m.author_display}</bdi>
              {' · '}
              {f.date(m.created_at, 'dateShort')}
            </p>
            <p className="cpw-text cpw-user-text" dir="auto">
              {m.body}
            </p>
            {m.media.length ? (
              <ul className="cpw-rev-files" aria-label={t('web.reviews.disputes.files')}>
                {m.media.map((x, i) => {
                  const name = x.caption ?? t('web.reviews.disputes.file', { n: i + 1 });
                  const thumb = thumbOf(x);
                  return (
                    <li key={x.attachment_id}>
                      {x.url ? (
                        <a href={x.url} target="_blank" rel="noopener noreferrer" className="cpw-link">
                          {/* eslint-disable-next-line @next/next/no-img-element -- a short-lived private link */}
                          {thumb ? <img src={thumb} alt={name} /> : name}
                        </a>
                      ) : (
                        <span className="cpw-caption">{name}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** A file the server still checks after its upload: the send waits and tries again this often. */
const NOT_READY_WAIT_MS = 2000;
const NOT_READY_TRIES = 5;

function Answer({
  thread,
  orgId,
  kept,
  reload,
}: {
  thread: DisputeThread;
  orgId: string;
  kept: KeptAnswers;
  reload: () => Promise<unknown>;
}) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const keptKey = `${orgId}:${thread.dispute_id}`;
  const group = `dispute:${keptKey}`;
  const [{ text, key }, setBox] = useState(() => kept.get(keptKey) ?? { text: '', key: uuidv7() });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [sent, setSent] = useState(false);

  const put = (next: { text: string; key: string }) => {
    setBox(next);
    kept.set(keptKey, next);
  };

  const send = async () => {
    setError(null);
    setSent(false);
    if (!text.trim()) return setError('web.reviews.disputes.errors.required');
    setBusy(true);
    let attempt = key;
    // Kept also without a change, so this attempt's key survives opening another dispute meanwhile.
    kept.set(keptKey, { text, key: attempt });
    const newKey = () => {
      attempt = uuidv7();
      // The box may have been closed and opened again meanwhile: its newer words stay.
      put({ text: kept.get(keptKey)?.text ?? text, key: attempt });
    };
    try {
      const uploads = uploadsOf(group);
      const assets = await Promise.all(uploads.map((u) => whenReady(u.id)));
      const media = assets.flatMap((a) => (a ? [a.id] : []));
      if (media.length < uploads.length) return setError('web.reviews.disputes.errors.files');
      for (let n = 1; ; n++) {
        try {
          await api.api('disputes.message_post', {
            path: { dispute_id: thread.dispute_id },
            body: { body: text.trim(), organization_id: orgId, ...(media.length ? { media_ids: media } : {}) },
            idempotencyKey: attempt,
          });
          break;
        } catch (err) {
          if (!(err instanceof ApiProblem && err.code === 'MEDIA_NOT_READY') || n >= NOT_READY_TRIES) throw err;
          newKey();
          await new Promise((r) => setTimeout(r, NOT_READY_WAIT_MS));
        }
      }
      releaseGroup(
        group,
        uploads.map((u) => u.id),
      );
      if (kept.get(keptKey)?.text === text) kept.delete(keptKey);
      setBox({ text: '', key: uuidv7() });
      setSent(true);
      await reload();
    } catch (err) {
      const p = err instanceof ApiProblem ? err : null;
      if (refused(err)) newKey();
      if (p?.code === 'IDEMPOTENCY_KEY_REUSED') {
        // Another text went out under this key and its answer was lost: the thread shows whether it arrived.
        setError('web.reviews.disputes.errors.maybeSent');
        await reload();
      } else if (p?.code === 'INVALID_TRANSITION' || p?.status === 404) {
        setError('web.reviews.disputes.errors.closed');
        await reload();
      } else if (p?.code === 'MEDIA_NOT_READY') setError('web.reviews.disputes.errors.notReady');
      else if (p?.code === 'REFERENCE_NOT_FOUND') setError('web.reviews.disputes.errors.files');
      else if (p?.status === 403) setError('web.reviews.disputes.errors.forbidden');
      else if (p?.status === 429) setError('web.reviews.disputes.errors.tooMany');
      else if (p?.code === 'NETWORK') setError('web.reviews.disputes.errors.offline');
      else setError('web.reviews.disputes.errors.failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="cpw-stack-sm" aria-labelledby="dispute-answer">
      <h3 id="dispute-answer" className="cpw-req-section-title">
        {t('web.reviews.disputes.answer')}
      </h3>
      {thread.reply_due_at ? (
        <Banner tone="info" text={t('web.reviews.disputes.due', { date: f.date(thread.reply_due_at, 'dateShort') })} />
      ) : null}
      <TextField
        multiline
        rows={4}
        label={t('web.reviews.disputes.answerLabel')}
        hint={t('web.reviews.disputes.answerHint')}
        value={text}
        maxLength={MAX_ANSWER}
        disabled={busy}
        onChange={(e) => {
          put({ text: e.target.value, key });
          setSent(false);
        }}
      />
      <UploadZone
        group={group}
        purpose="review_evidence"
        organizationId={orgId}
        paste={false}
        max={MAX_EVIDENCE}
        label={t('web.reviews.disputes.evidence')}
        hint={t('web.reviews.disputes.evidenceHint')}
      />
      {error ? (
        <p className="cpw-error" role="alert">
          {t(error)}
        </p>
      ) : null}
      <p className="cpw-caption" role="status">
        {sent ? t('web.reviews.disputes.sent') : null}
      </p>
      <div>
        <Button variant="primary" loading={busy} onClick={() => void send()}>
          {t('web.reviews.disputes.send')}
        </Button>
      </div>
    </section>
  );
}

function Withdraw({ disputeId }: { disputeId: string }) {
  const t = useT();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const yes = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (confirm) yes.current?.querySelector('button')?.focus();
  }, [confirm]);

  const withdraw = async () => {
    setBusy(true);
    setError(false);
    try {
      await api.api('disputes.withdraw', { path: { dispute_id: disputeId } });
    } catch (err) {
      // Decided or withdrawn meanwhile: the thread read below shows it.
      if (!(err instanceof ApiProblem && err.code === 'INVALID_TRANSITION')) setError(true);
    } finally {
      setBusy(false);
      for (const op of ['disputes.messages_list', 'disputes.mine_list', 'disputes.get', 'reviews.org_get'])
        void queryClient.invalidateQueries({ queryKey: [op] });
    }
  };

  return (
    <section className="cpw-stack-xs" aria-label={t('web.reviews.disputes.withdraw')}>
      {confirm ? (
        <>
          <p className="cpw-text">{t('web.reviews.disputes.withdrawAsk')}</p>
          <div className="cpw-inline-buttons" ref={yes}>
            <Button size="sm" variant="danger" loading={busy} onClick={() => void withdraw()}>
              {t('web.reviews.disputes.withdrawYes')}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(false)}>
              {t('common.actions.cancel')}
            </Button>
          </div>
        </>
      ) : (
        <div>
          <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
            {t('web.reviews.disputes.withdraw')}
          </Button>
        </div>
      )}
      {error ? (
        <p className="cpw-error" role="alert">
          {t('web.reviews.disputes.withdrawFailed')}
        </p>
      ) : null}
    </section>
  );
}
