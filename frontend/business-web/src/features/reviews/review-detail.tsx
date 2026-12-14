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
// Not copied: the Workshop app's "Flag or request mediation" link to this page. Neither has an operation for a
// business (the contract has no review flag or dispute operation for P*), so the pane says to contact CarPal.
// Errors: 403 "Ask the owner"; 409 DUPLICATE (someone saved a draft meanwhile) and a version mismatch reload and load
// the server's draft; INVALID_TRANSITION and 404 reload and say the review changed.
import type { AiInsight, OrgReview, ReviewResponse } from '@carpal/api-contracts';
import { ReplyEditor, StateBlock, StatusChip, Stars } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { aiOff, runInsightJob } from '@/features/requests';
import { providerMay, useActiveBusiness } from '@/features/shell';
import { ApiProblem } from '@/lib/api/problem';
import { apiQueryKey, useApiClient, useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import {
  MAX_REPLY,
  REPLY_TONES,
  draftOf,
  replyText,
  reviewVehicle,
  riskFlags,
  saveStep,
  savedReply,
  textLocale,
  workOf,
  type ReplyTone,
} from './reviews-model';

export function ReviewDetail({ orgId, reviewId }: { orgId: string; reviewId: string }) {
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
          <ReplyForm r={r} orgId={orgId} reload={q.refetch} />
        ) : (
          <Banner
            tone="info"
            icon="info"
            text={t(r.response_draft ? 'provider.replies.review.staffDraft' : 'provider.replies.review.staff')}
          />
        )
      ) : null}

      <p className="cpw-caption">{t('web.reviews.flagNote')}</p>
    </article>
  );
}

type AiRun = 'idle' | 'running' | 'off' | 'failed';
type Busy = 'save' | 'publish' | 'delete' | null;
type Pending = { insight: AiInsight; text: string; tone: ReplyTone | null };

/** The editor of a P+ member (copied from the Workshop app's ReplyForm). */
function ReplyForm({ r, orgId, reload }: { r: OrgReview; orgId: string; reload: () => Promise<{ data?: OrgReview }> }) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const path = { org_id: orgId, review_id: r.id };
  const saved = savedReply(r.response_draft);
  // A published reply without a draft shows "Change the reply" first; otherwise the editor is open.
  const [editing, setEditing] = useState(!r.response || !!r.response_draft);
  const [text, setText] = useState(r.response_draft?.response_text ?? '');
  const textRef = useRef(text);
  const [insightId, setInsightId] = useState<string | null>(r.response_draft?.ai_draft_insight_id ?? null);
  const [insight, setInsight] = useState<AiInsight | null>(null);
  const [aiUsed, setAiUsed] = useState(!!r.response_draft?.ai_assisted);
  const [lastAiText, setLastAiText] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [tone, setTone] = useState<ReplyTone | null>(null);
  const [ai, setAi] = useState<AiRun>('idle');
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);

  const write = (next: string) => {
    textRef.current = next;
    setText(next);
  };
  const putDraft = (draft: ReviewResponse | null) =>
    queryClient.setQueryData<OrgReview>(apiQueryKey('reviews.org_get', { path }), (old) => (old ? { ...old, response_draft: draft } : old));
  // The inbox, its counts and the dashboard's Replies tile (every reviews.org_list read, paged or not).
  const listsChanged = () => void queryClient.invalidateQueries({ queryKey: ['reviews.org_list'] });

  /** Loads the server's state again and takes its draft into the box (someone else saved meanwhile). */
  const adopt = async () => {
    const fresh = (await reload().catch(() => null))?.data;
    const d = fresh?.response_draft ?? null;
    write(d?.response_text ?? '');
    setInsightId(d?.ai_draft_insight_id ?? null);
    setInsight(null);
    setAiUsed(!!d?.ai_assisted);
    setLastAiText(null);
    setPending(null);
    listsChanged();
  };

  const fail = async (err: unknown) => {
    if (!(err instanceof ApiProblem)) return setError('provider.replies.review.errors.failed');
    if (err.status === 403) return setError('provider.replies.review.errors.forbidden');
    if (err.code === 'DUPLICATE' || err.code === 'VERSION_MISMATCH' || err.status === 412) {
      await adopt();
      return setError('provider.replies.review.errors.draftExists');
    }
    if (err.code === 'INVALID_TRANSITION' || err.status === 404) {
      await adopt();
      return setError('provider.replies.review.errors.changed');
    }
    if (err.status === 422) return setError('provider.replies.review.errors.text');
    if (err.status === 429) return setError('provider.replies.review.errors.tooMany');
    if (err.code === 'NETWORK') return setError('provider.replies.review.errors.offline');
    return setError('provider.replies.review.errors.failed');
  };

  /** Saves the box as the review's draft (reviews-model saveStep) and returns the saved reply. */
  const persist = async (body: string): Promise<ReviewResponse> => {
    const content_locale = textLocale(body, r.content_locale);
    const create = () =>
      api.api('review_responses.create', {
        path,
        body: { response_text: body, content_locale, ...(insightId ? { ai_draft_insight_id: insightId } : {}) },
      });
    let next: ReviewResponse;
    switch (saveStep(saved, { text: body, insightId })) {
      case 'create':
        next = await create();
        break;
      case 'recreate':
        await api.api('review_responses.delete', { path: { ...path, response_id: saved!.id } });
        putDraft(null);
        next = await create();
        break;
      case 'update':
        next = await api.api('review_responses.update', {
          path: { ...path, response_id: saved!.id },
          body: { response_text: body, content_locale },
          ifMatch: `"v${saved!.version}"`,
        });
        break;
      default:
        return r.response_draft!;
    }
    putDraft(next);
    return next;
  };

  const run = async (kind: Exclude<Busy, null>, work: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      await work();
    } catch (err) {
      await fail(err);
    } finally {
      setBusy(null);
    }
  };

  const save = () => {
    const body = replyText(text);
    if (!body) return setError('provider.replies.review.errors.required');
    void run('save', async () => {
      await persist(body);
      listsChanged();
      setNotice('provider.replies.review.saved');
    });
  };

  // Publish only by this click (PRV-GD-06): save what the box holds, then publish that reply.
  const publish = () => {
    const body = replyText(text);
    if (!body) return setError('provider.replies.review.errors.required');
    void run('publish', async () => {
      const draft = await persist(body);
      await api.api('review_responses.publish', { path: { ...path, response_id: draft.id } });
      await reload().catch(() => null);
      listsChanged();
      write('');
      setInsightId(null);
      setInsight(null);
      setAiUsed(false);
      setLastAiText(null);
      setPending(null);
      setEditing(false);
      setNotice('provider.replies.review.publishedDone');
    });
  };

  const discard = () => {
    if (!saved) return;
    void run('delete', async () => {
      await api.api('review_responses.delete', { path: { ...path, response_id: saved.id } });
      putDraft(null);
      listsChanged();
      write('');
      setInsightId(null);
      setInsight(null);
      setAiUsed(false);
      setLastAiText(null);
      setPending(null);
      setEditing(!r.response);
      setNotice('provider.replies.review.deleted');
    });
  };

  const apply = (p: Pending) => {
    write(p.text);
    setInsight(p.insight);
    setInsightId(p.insight.id);
    setLastAiText(p.text);
    setAiUsed(true);
    setPending(null);
    if (p.tone) setTone(p.tone);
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
      const p: Pending = { insight: got, text: d.text, tone: d.tone ?? next };
      // Never over the person's own words: an empty box or an untouched earlier AI draft is replaced, else it waits.
      const current = textRef.current;
      if (!current.trim() || current === lastAiText) apply(p);
      else setPending(p);
    } catch (err) {
      setAi(aiOff(err) ? 'off' : 'failed');
    }
  };

  if (!editing)
    return (
      <div className="cpw-stack-sm">
        <div role="status">{notice ? <Banner tone="success" icon="check" text={t(notice)} /> : null}</div>
        <div>
          <Button
            icon="edit"
            onClick={() => {
              write(r.response?.response_text ?? '');
              setNotice(null);
              setEditing(true);
            }}
          >
            {t('provider.replies.review.edit')}
          </Button>
        </div>
      </div>
    );

  const flags = riskFlags(insight, r.response_draft);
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
          : !aiUsed && !text.trim()
            ? t('provider.replies.review.ai.intro')
            : undefined;

  return (
    <section className="cpw-stack-sm" aria-labelledby="reply-editor">
      <h3 id="reply-editor" className="cpw-req-section-title">
        {t(r.response ? 'provider.replies.review.changeTitle' : 'provider.replies.review.editorTitle')}
      </h3>
      {r.response ? <p className="cpw-caption">{t('provider.replies.review.changeNote')}</p> : null}
      <div role="status">{notice ? <Banner tone="success" icon="check" text={t(notice)} /> : null}</div>
      <ReplyEditor
        value={text}
        onChange={(v) => {
          write(v);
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
            ? { tones: [], tone: null, onTone: () => undefined, busy: false, status: aiStatus, used: aiUsed }
            : {
                tones: REPLY_TONES.map((k) => ({ key: k, label: t(`provider.replies.review.tones.${k}`) })),
                tone,
                onTone: (k) => void askAi(k),
                busy: ai === 'running',
                status: aiStatus,
                used: aiUsed,
              }
        }
        risk={risk}
        error={error ? t(error) : undefined}
        save={{ onClick: save, busy: busy === 'save', disabled: busy !== null || ai === 'running' }}
        publish={{ onClick: publish, busy: busy === 'publish', disabled: busy !== null || ai === 'running' }}
      >
        {pending ? (
          <div className="cpw-req-ai cpw-stack-xs" data-testid="ai-pending">
            <span className="cpw-badges">
              <StatusChip label={t('provider.replies.review.ai.ready')} tone="accent" />
            </span>
            <p className="cpw-text cpw-user-text" dir="auto" lang={pending.insight.locale}>
              {pending.text}
            </p>
            <p className="cpw-caption">{t('provider.replies.review.ai.kept')}</p>
            <div className="cpw-inline-buttons">
              <Button size="sm" onClick={() => apply(pending)}>
                {t('provider.replies.review.ai.use')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPending(null)}>
                {t('provider.replies.review.ai.keep')}
              </Button>
            </div>
          </div>
        ) : null}
        {saved ? (
          <p className="cpw-caption" data-testid="draft-saved">
            {t('provider.replies.review.draftSaved', {
              name: r.response_draft!.responded_by_display,
              time: f.relative(r.response_draft!.updated_at),
            })}{' '}
            <button type="button" className="cpw-link" onClick={discard} disabled={busy !== null}>
              {t('provider.replies.review.editor.discard')}
            </button>
          </p>
        ) : null}
      </ReplyEditor>
    </section>
  );
}
