'use client';
// The chosen review of the provider Web UI (PP9.T2; P-REV-02; Docs/11 Ch.8), in the pane of the reviews page. Copied
// from pwa/src/features/provider/review-reply.tsx (PW5.T3): the review and its context (stars, confirmation label,
// car, kind of work, "Disputed by the business"), the published reply, and the reply editor (business-ui ReplyEditor):
// tone chips ask ai.review_response_draft for a labelled draft (a 202 job, PRV-GD-06), the draft goes into an
// editable box (never over text the person wrote: a new draft then waits with "Use this draft"), the AI risk note,
// Save draft and Publish reply. Saving follows reviews-model saveStep, so the backend records ai_assisted and
// edited_after_ai truly. Publishing is one click and nothing else publishes. A published reply is changed by a new
// draft that replaces it when published. Staff (P*) read the review and the reply and are told to ask the owner
// (review_responses.* is P+). A removed review is read-only.
// "Flag or request mediation", which the Workshop app links to this page for, opens a dispute (flag-review.tsx, PP10).
// Changed from the Workshop app: the person's words are never lost to a colleague's draft (reviews-model ReplyBox). The
// box saves against the draft it was loaded from; another draft found by a refetch, a 409 DUPLICATE or a version
// mismatch fills an untouched box and otherwise waits beside the words until the person chooses. Publish and delete
// have no version check in the contract, so the draft is read again first. Unsaved words stay while another review is
// opened on the page. Errors: 403 "Ask the owner"; INVALID_TRANSITION and 404 reload and say the review changed.
import type { Dispute, OrgReview, ReviewResponse } from '@carpal/api-contracts';
import { ReplyEditor, StateBlock, StatusChip, Stars } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { aiOff, runInsightJob } from '@/features/requests';
import { providerMay, useActiveBusiness } from '@/features/shell';
import { ApiProblem } from '@/lib/api/problem';
import { apiQueryKey, useApiClient, useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { FlagReview } from './flag-review';
import {
  MAX_REPLY,
  REPLY_TONES,
  boxOf,
  draftOf,
  isTouched,
  keepMine,
  offerAiDraft,
  reconcileBox,
  replyText,
  reviewVehicle,
  riskFlags,
  sameDraft,
  sameText,
  saveStep,
  savedReply,
  textLocale,
  withAiDraft,
  workOf,
  type ReplyBox,
  type ReplyTone,
} from './reviews-model';

/** Reply boxes with unsaved words, by review: kept by the page while another review is open. */
export type KeptReplies = Map<string, ReplyBox>;

export function ReviewDetail({
  orgId,
  reviewId,
  kept,
  openDispute,
  disputeHref,
}: {
  orgId: string;
  reviewId: string;
  kept: KeptReplies;
  /** For "Flag or request mediation" (flag-review.tsx). */
  openDispute: Dispute | null;
  disputeHref: ((id: string) => string) | null;
}) {
  const t = useT();
  const f = useFormat();
  const business = useActiveBusiness();
  const path = { org_id: orgId, review_id: reviewId };
  const q = useApiQuery('reviews.org_get', { path }, { refetchOnWindowFocus: true, staleTime: 10_000 });
  const r = q.data;

  if (!r) {
    if (q.isPending) return <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.reviews.loadingOne')} />;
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

  const vehicle = reviewVehicle(r.vehicle);
  const work = workOf(r);
  return (
    <article className="cpw-req-detail" aria-labelledby="review-title" data-testid="review-detail">
      <header className="cpw-stack-xs">
        <h2 id="review-title" className="cpw-req-title">
          {t('provider.replies.review.title', { name: r.author.display_name })}
        </h2>
        <p className="cpw-caption">
          {[t(`provider.replies.label.${r.label}`), vehicle, work].filter(Boolean).map((x, i) => (
            <span key={i}>
              {i > 0 ? ' · ' : null}
              <bdi>{x}</bdi>
            </span>
          ))}
        </p>
      </header>

      <section className="cpw-stack-sm" aria-label={t('provider.replies.review.reviewLabel')}>
        <span className="cpw-badges">
          <Stars
            rating={r.overall_rating}
            label={t('provider.replies.card.stars', { value: f.number(r.overall_rating) })}
            text={f.number(r.overall_rating, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
          />
          <span className="cpw-caption">{t('provider.replies.review.written', { date: f.date(r.published_at, 'dateShort') })}</span>
          {r.disputed_by_business ? <StatusChip label={t('provider.replies.card.disputed')} tone="danger" /> : null}
        </span>
        {r.title ? (
          <p className="cpw-label cpw-user-text" dir="auto" lang={r.content_locale}>
            {r.title}
          </p>
        ) : null}
        <p className="cpw-text cpw-user-text" dir="auto" lang={r.content_locale} data-testid="review-body">
          {r.body}
        </p>
        {r.service_date || r.would_return !== null ? (
          <p className="cpw-caption">
            {r.service_date ? t('provider.replies.review.visit', { date: f.calendarDate(r.service_date) }) : null}
            {r.service_date && r.would_return !== null ? ' · ' : null}
            {r.would_return === true
              ? t('provider.replies.review.wouldReturn')
              : r.would_return === false
                ? t('provider.replies.review.wouldNotReturn')
                : null}
          </p>
        ) : null}
      </section>

      {r.status !== 'published' ? <Banner tone="warn" icon="info" text={t('provider.replies.review.removed')} /> : null}

      {r.response ? (
        <section className="cpw-stack-xs" aria-labelledby="review-published" data-testid="published-reply">
          <h3 id="review-published" className="cpw-req-section-title">
            {t('provider.replies.review.published')}
          </h3>
          <p className="cpw-text cpw-user-text" dir="auto" lang={r.response.content_locale}>
            {r.response.response_text}
          </p>
          <p className="cpw-caption">{t('provider.replies.review.publishedOn', { time: f.relative(r.response.published_at) })}</p>
        </section>
      ) : null}

      {r.status === 'published' ? (
        providerMay(business.role, 'review_responses.create') ? (
          <ReplyForm r={r} orgId={orgId} reload={q.refetch} kept={kept} />
        ) : (
          <Banner
            tone="info"
            icon="info"
            text={t(r.response_draft ? 'provider.replies.review.staffDraft' : 'provider.replies.review.staff')}
          />
        )
      ) : null}

      {r.status === 'published' ? <FlagReview r={r} orgId={orgId} open={openDispute} disputeHref={disputeHref} /> : null}
    </article>
  );
}

type AiRun = 'idle' | 'running' | 'off' | 'failed';
type Busy = 'save' | 'publish' | 'delete' | null;
type Reload = () => Promise<{ data?: OrgReview; error: unknown }>;

/** The server's draft is not the one this box was loaded from. */
class DraftMoved extends Error {}

/** The editor of a P+ member (from the Workshop app's ReplyForm; see the file header for what differs). */
function ReplyForm({ r, orgId, reload, kept }: { r: OrgReview; orgId: string; reload: Reload; kept: KeptReplies }) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const path = { org_id: orgId, review_id: r.id };
  const keptKey = `${orgId}:${r.id}`;
  const live = r.response_draft;
  const [initial] = useState(() => kept.get(keptKey) ?? boxOf(live));
  const [box, setBox] = useState<ReplyBox>(() => reconcileBox(initial, live));
  // The server draft the box was last compared with.
  const [seen, setSeen] = useState(live);
  // A published reply without a draft shows "Change the reply" first; otherwise the editor is open.
  const [editing, setEditing] = useState(!r.response || !!live || isTouched(box));
  const [tone, setTone] = useState<ReplyTone | null>(null);
  const [ai, setAi] = useState<AiRun>('idle');
  const [busy, setBusy] = useState<Busy>(null);
  // Kept words whose saved draft is gone meanwhile are unsaved again.
  const [error, setError] = useState<MessageKey | null>(initial.base && !box.base ? 'provider.replies.review.errors.changed' : null);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLElement>(null);
  const focusText = useRef(false);
  const { base, text, theirs, pending } = box;

  // A draft read again (never halfway through this box's own save, which deletes and creates).
  if (!busy && live !== seen) {
    setSeen(live);
    const next = reconcileBox(box, live);
    if (next !== box) {
      setBox(next);
      if (live) setEditing(true);
      else if (!isTouched(box)) setEditing(!r.response);
      else if (base) setError('provider.replies.review.errors.changed');
    }
  }

  useEffect(() => {
    if (isTouched(box)) kept.set(keptKey, box);
    else kept.delete(keptKey);
  }, [box, kept, keptKey]);

  // Publishing and deleting remove the button that was pressed: the result takes the focus.
  useEffect(() => {
    if (notice === 'provider.replies.review.publishedDone' || notice === 'provider.replies.review.deleted') statusRef.current?.focus();
  }, [notice]);

  // A choice that removes its own buttons gives the focus to the text it was about.
  useEffect(() => {
    if (!focusText.current) return;
    focusText.current = false;
    editorRef.current?.querySelector('textarea')?.focus();
  });

  /** Puts the saved draft in the cache; a read still on its way would bring the older one back. */
  const putDraft = async (draft: ReviewResponse | null) => {
    const queryKey = apiQueryKey('reviews.org_get', { path });
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<OrgReview>(queryKey, (old) => (old ? { ...old, response_draft: draft } : old));
    // The saved draft may keep another insight than the box was saved with (an update cannot change it).
    setBox((b) => ({
      ...b,
      base: draft,
      insightId: draft && b.insightId === box.insightId ? (draft.ai_draft_insight_id ?? null) : b.insightId,
    }));
  };
  // The inbox, its counts and the dashboard's Replies tile (every reviews.org_list read, paged or not).
  const listsChanged = () => void queryClient.invalidateQueries({ queryKey: ['reviews.org_list'] });

  /**
   * Publish and delete take no version: stop when the server's draft is not the one in this box. Read by a call of its
   * own: the query's refetch is cancelled when another review is opened, and then answers with the old cached draft.
   */
  const confirmBase = async () => {
    const now = await api.api('reviews.org_get', { path });
    const queryKey = apiQueryKey('reviews.org_get', { path });
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<OrgReview>(queryKey, now);
    if (!sameDraft(now.response_draft ?? null, base)) throw new DraftMoved();
  };

  /** Reads the review again after a conflict and says what happened; the box itself follows reconcileBox. */
  const conflict = async (kind: Exclude<Busy, null>) => {
    const got = await reload().catch(() => null);
    listsChanged();
    if (!got || got.error) return setError('provider.replies.review.errors.failed');
    const now = got.data?.response_draft ?? null;
    if (!now) return setError('provider.replies.review.errors.changed');
    if (sameDraft(now, base)) return setError('provider.replies.review.errors.failed');
    if (!isTouched(box)) return setError('provider.replies.review.errors.draftExists');
    // The same words are saved already (an answer that was lost). Other words: the choice beside the box says it.
    if (!sameText(now.response_text, text)) return;
    if (kind === 'save') setNotice('provider.replies.review.saved');
    else setError('provider.replies.review.errors.failed');
  };

  const fail = async (err: unknown, kind: Exclude<Busy, null>) => {
    if (err instanceof DraftMoved) return conflict(kind);
    if (!(err instanceof ApiProblem)) return setError('provider.replies.review.errors.failed');
    if (err.status === 403) return setError('provider.replies.review.errors.forbidden');
    if (
      err.code === 'DUPLICATE' ||
      err.code === 'VERSION_MISMATCH' ||
      err.code === 'INVALID_TRANSITION' ||
      err.status === 412 ||
      err.status === 404
    )
      return conflict(kind);
    if (err.status === 422) return setError('provider.replies.review.errors.text');
    if (err.status === 429) return setError('provider.replies.review.errors.tooMany');
    if (err.code === 'NETWORK') return setError('provider.replies.review.errors.offline');
    return setError('provider.replies.review.errors.failed');
  };

  /** Saves the box as the review's draft (reviews-model saveStep) and returns the saved reply. */
  const persist = async (body: string, kind: 'save' | 'publish'): Promise<ReviewResponse> => {
    const { insightId } = box;
    const content_locale = textLocale(body, r.content_locale);
    const create = () =>
      api.api('review_responses.create', {
        path,
        body: { response_text: body, content_locale, ...(insightId ? { ai_draft_insight_id: insightId } : {}) },
      });
    let next: ReviewResponse;
    switch (saveStep(savedReply(base), { text: body, insightId })) {
      case 'create':
        next = await create();
        break;
      case 'recreate':
        await confirmBase();
        await api.api('review_responses.delete', { path: { ...path, response_id: base!.id } });
        await putDraft(null);
        next = await create();
        break;
      case 'update':
        next = await api.api('review_responses.update', {
          path: { ...path, response_id: base!.id },
          body: { response_text: body, content_locale },
          ifMatch: `"v${base!.version}"`,
        });
        break;
      default:
        if (kind === 'publish') await confirmBase();
        return base!;
    }
    await putDraft(next);
    listsChanged();
    return next;
  };

  const run = async (kind: Exclude<Busy, null>, work: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      await work();
    } catch (err) {
      await fail(err, kind);
    } finally {
      setBusy(null);
    }
  };

  const save = () => {
    const body = replyText(text);
    if (!body) return setError('provider.replies.review.errors.required');
    void run('save', async () => {
      const saved = await persist(body, 'save');
      // Also when another review was opened meanwhile: these words are saved (an AI draft still waiting is not).
      const left = kept.get(keptKey);
      if (left && !left.pending && sameText(left.text, body)) kept.delete(keptKey);
      // More was typed before leaving: it follows this save, which is not a colleague's draft.
      else if (left && sameDraft(left.base, base)) {
        const insightId = left.insightId === box.insightId ? (saved.ai_draft_insight_id ?? null) : left.insightId;
        kept.set(keptKey, { ...left, base: saved, insightId });
      }
      setNotice('provider.replies.review.saved');
    });
  };

  /** The box after its reply was published or its draft deleted. */
  const empty = () => {
    setBox(boxOf(null));
    // Also when the person opened another review meanwhile and this editor is gone.
    kept.delete(keptKey);
  };

  // Publish only by this click (PRV-GD-06): save what the box holds, then publish that reply.
  const publish = () => {
    const body = replyText(text);
    if (!body) return setError('provider.replies.review.errors.required');
    void run('publish', async () => {
      const draft = await persist(body, 'publish');
      try {
        await api.api('review_responses.publish', { path: { ...path, response_id: draft.id } });
      } catch (err) {
        // Words saved by this click count as the person's own until the draft is read again: a colleague may have
        // deleted or replaced it, and an untouched box would follow.
        if (draft !== base) {
          // Gone on the server: the next read may fail, and the cached copy would count as a draft again.
          if (err instanceof ApiProblem && (err.status === 404 || err.code === 'INVALID_TRANSITION')) await putDraft(null);
          setBox((b) => ({ ...b, base: null }));
          // Also when another review was opened meanwhile and this editor is gone.
          if (!kept.has(keptKey)) kept.set(keptKey, { ...box, base: null });
        }
        throw err;
      }
      // Not a draft any more, also when the read below fails.
      await putDraft(null);
      empty();
      await reload().catch(() => null);
      listsChanged();
      setEditing(false);
      setNotice('provider.replies.review.publishedDone');
    });
  };

  const discard = () => {
    if (!base) return;
    void run('delete', async () => {
      await confirmBase();
      await api.api('review_responses.delete', { path: { ...path, response_id: base.id } });
      await putDraft(null);
      listsChanged();
      empty();
      setEditing(!r.response);
      setNotice('provider.replies.review.deleted');
    });
  };

  const askAi = async (key: string) => {
    const next = key as ReplyTone;
    setTone(next);
    setAi('running');
    setError(null);
    try {
      const got = await runInsightJob(api, () =>
        api.api('ai.review_response_draft', { path, body: { tone: next, locale: r.content_locale } }),
      );
      const d = draftOf(got);
      if (!got || !d) return setAi('failed');
      setAi('idle');
      // Never over the person's own words (offerAiDraft).
      setBox((b) => offerAiDraft(b, { insight: got, text: d.text, tone: d.tone ?? next }));
    } catch (err) {
      setAi(aiOff(err) ? 'off' : 'failed');
    }
  };

  const flags = riskFlags(box.insight, base);
  const risk =
    flags === null
      ? null
      : flags.length === 0
        ? { text: t('provider.replies.review.risk.none'), alert: false }
        : {
            text: t('provider.replies.review.risk.flags', { flags: flags.map((x) => t(`provider.replies.review.risk.${x}`)).join(', ') }),
            alert: true,
          };
  const aiStatus =
    ai === 'running'
      ? t('provider.replies.review.ai.running')
      : ai === 'off'
        ? t('provider.replies.review.ai.off')
        : ai === 'failed'
          ? t('provider.replies.review.ai.failed')
          : !box.aiUsed && !text.trim()
            ? t('provider.replies.review.ai.intro')
            : undefined;

  const editor = (
    <section className="cpw-stack-sm" aria-labelledby="reply-editor" ref={editorRef}>
      <h3 id="reply-editor" className="cpw-req-section-title">
        {t(r.response ? 'provider.replies.review.changeTitle' : 'provider.replies.review.editorTitle')}
      </h3>
      {r.response ? <p className="cpw-caption">{t('provider.replies.review.changeNote')}</p> : null}
      <ReplyEditor
        value={text}
        onChange={(v) => {
          // The reply being published or deleted is the one that was on screen at the click.
          if (busy === 'publish' || busy === 'delete') return;
          setBox((b) => ({ ...b, text: v }));
          setNotice(null);
        }}
        maxLength={MAX_REPLY}
        counter={t('provider.replies.review.editor.counter', { count: f.number([...text].length), max: f.number(MAX_REPLY) })}
        hint={t('provider.replies.review.editor.hint')}
        lang={text.trim() ? textLocale(text, r.content_locale) : undefined}
        words={{
          label: t('provider.replies.review.editor.label'),
          aiLabel: t('provider.replies.review.editor.aiLabel'),
          tones: t('provider.replies.review.editor.tones'),
          save: t('provider.replies.review.editor.save'),
          publish: t('provider.replies.review.editor.publish'),
        }}
        ai={
          ai === 'off'
            ? { tones: [], tone: null, onTone: () => undefined, busy: false, status: aiStatus, used: box.aiUsed }
            : {
                tones: REPLY_TONES.map((k) => ({ key: k, label: t(`provider.replies.review.tones.${k}`) })),
                tone,
                onTone: (k) => void askAi(k),
                busy: ai === 'running' || busy === 'delete',
                status: aiStatus,
                used: box.aiUsed,
              }
        }
        risk={risk}
        error={error ? t(error) : undefined}
        save={{ onClick: save, busy: busy === 'save', disabled: busy !== null || ai === 'running' || !!theirs }}
        publish={{ onClick: publish, busy: busy === 'publish', disabled: busy !== null || ai === 'running' || !!theirs }}
      >
        {theirs ? (
          <div className="cpw-req-ai cpw-stack-xs" data-testid="their-draft" role="group" aria-label={t('web.reviews.theirDraft')}>
            <span className="cpw-badges">
              <StatusChip label={t('web.reviews.theirDraft')} tone="signal" />
            </span>
            <p className="cpw-caption" role="alert">
              {t('web.reviews.theirDraftText', { name: theirs.responded_by_display })}
            </p>
            <p className="cpw-text cpw-user-text" dir="auto" lang={theirs.content_locale}>
              {theirs.response_text}
            </p>
            <div className="cpw-inline-buttons">
              <Button
                size="sm"
                onClick={() => {
                  focusText.current = true;
                  setBox(boxOf(theirs));
                }}
              >
                {t('provider.replies.review.ai.use')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  focusText.current = true;
                  setBox(keepMine);
                }}
              >
                {t('provider.replies.review.ai.keep')}
              </Button>
            </div>
          </div>
        ) : null}
        {pending ? (
          <div className="cpw-req-ai cpw-stack-xs" data-testid="ai-pending" role="group" aria-label={t('provider.replies.review.ai.ready')}>
            <span className="cpw-badges">
              <StatusChip label={t('provider.replies.review.ai.ready')} tone="accent" />
            </span>
            <p className="cpw-text cpw-user-text" dir="auto" lang={pending.insight.locale}>
              {pending.text}
            </p>
            <p className="cpw-caption">{t('provider.replies.review.ai.kept')}</p>
            <div className="cpw-inline-buttons">
              <Button
                size="sm"
                onClick={() => {
                  focusText.current = true;
                  setBox((b) => withAiDraft(b, pending));
                  if (pending.tone) setTone(pending.tone);
                }}
              >
                {t('provider.replies.review.ai.use')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  focusText.current = true;
                  setBox((b) => ({ ...b, pending: null }));
                }}
              >
                {t('provider.replies.review.ai.keep')}
              </Button>
            </div>
          </div>
        ) : null}
        {base && !theirs ? (
          <p className="cpw-caption" data-testid="draft-saved">
            {t('provider.replies.review.draftSaved', {
              name: base.responded_by_display,
              time: f.relative(base.updated_at),
            })}{' '}
            <button type="button" className="cpw-link" onClick={discard} disabled={busy !== null || ai === 'running'}>
              {t('provider.replies.review.editor.discard')}
            </button>
          </p>
        ) : null}
      </ReplyEditor>
    </section>
  );

  return (
    <div className="cpw-stack-sm">
      <div role="status" ref={statusRef} tabIndex={-1}>
        {notice ? <Banner tone="success" icon="check" text={t(notice)} /> : null}
      </div>
      {editing ? (
        editor
      ) : (
        <div>
          <Button
            icon="edit"
            onClick={() => {
              focusText.current = true;
              setBox({ ...boxOf(null), text: r.response?.response_text ?? '' });
              setNotice(null);
              setError(null);
              setEditing(true);
            }}
          >
            {t('provider.replies.review.edit')}
          </Button>
        </div>
      )}
    </div>
  );
}
