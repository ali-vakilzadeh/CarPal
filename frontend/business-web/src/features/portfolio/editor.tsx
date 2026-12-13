'use client';
// Showcase editor of the provider Web UI (provider plan PP8.T2, P-PORT-02) in the portfolio's pane (?i=<item>). There
// is no single-item read: the showcase is found in the list (PRV-BR-14). Copied from
// pwa/src/features/provider/showcase.tsx (PW7.T5-T6) with what the desktop adds:
// - Before and After columns: a photo is dragged to the other column or another place, or moved with buttons
//   (arrange.tsx); the order is saved as pairs (n-th Before with n-th After, media.attachment_update) with the draft.
// - Save draft beside Next: the caption, tags, cover, order and blur choices are saved without moving on.
// - Archive (P-PORT-01 "Publish/unpublish, Delete": one server action, provider.portfolio_archive) and, for a live
//   showcase, its public page on the consumer site.
// Check: each photo with its plate-and-face flag from the AI composer (ai.showcase_compose, started once by the new
// form, ?job=); a flagged photo is blurred unless Keep is picked. The caption is the person's own words, or the AI
// draft as a labelled draft that never replaces what they wrote; saving it is the approval (ai_approved, SEC-AI-3).
// Send: "Ask <customer> to approve" (provider.portfolio_consent_request), enabled only when every photo's redaction is
// done on the server. Then Waiting for customer: an owner or manager publishes once the customer approves. A refused
// Publish (CONSENT_REQUIRED) does not say why (PRV-BR-19), so Ask again sits beside it.
import type { AiInsight, InsightPayload_showcase_caption, MediaAsset, PortfolioItem } from '@carpal/api-contracts';
import { PhotoCheck, ShowcaseSteps, StateBlock, StatusChip, showcaseTone, type RedactionChoice } from '@carpal/business-ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { Chip } from '@/components/ds/chip';
import { Icon } from '@/components/ds/icon';
import { TextField } from '@/components/ds/text-field';
import { aiOff, runInsightJob } from '@/features/requests';
import { providerMay, useActiveBusiness } from '@/features/shell';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient, useApiQuery } from '@/lib/api/query';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey, Translate } from '@/lib/i18n/keys';
import { useTaxonomyNodes } from '@/lib/taxonomy';
import { PhotoBoard } from './arrange';
import {
  MAX_CAPTION,
  MAX_TAGS,
  attachmentPlan,
  captionStep,
  columnsOf,
  coverOf,
  findShowcase,
  itemActions,
  itemEtag,
  keepArranged,
  moveBefore,
  movePhoto,
  photosOf,
  publicShowcaseUrl,
  publishOutcome,
  redactionGate,
  showcaseState,
  tagIdsFrom,
  type PhotoRole,
  type PublishOutcome,
} from './model';
import { useShowcaseSteps } from './new-showcase';

export const itemKey = (orgId: string, id: string) => ['provider.portfolio_list', 'item', orgId, id] as const;

function captionOf(i: AiInsight | null | undefined): { id: string; caption: string; tags: string[] } | null {
  if (!i || i.insight_type !== 'showcase_caption' || !i.structured_payload) return null;
  const p = i.structured_payload as InsightPayload_showcase_caption;
  return p.caption ? { id: i.id, caption: p.caption.slice(0, MAX_CAPTION), tags: p.tags ?? [] } : null;
}

/** The message of a failed save or send. */
function failure(err: unknown): MessageKey {
  if (err instanceof ApiProblem && err.status === 403) return 'provider.photos.errors.forbidden';
  if (err instanceof ApiProblem && err.status === 429) return 'provider.photos.errors.tooMany';
  if (err instanceof ApiProblem && err.code === 'NETWORK') return 'provider.photos.errors.offline';
  return 'provider.photos.errors.failed';
}

export interface ShowcaseEditorProps {
  orgId: string;
  itemId: string;
  jobId: string | null;
  aiState: string | null;
  /** Photos the new form could not attach. */
  missed: number;
  pwaUrl: string;
  /** The page without a chosen showcase (after Archive). */
  closeHref: string;
}

export function ShowcaseEditor(props: ShowcaseEditorProps) {
  const t = useT();
  const api = useApiClient();
  const { orgId, itemId } = props;
  const q = useQuery({ queryKey: itemKey(orgId, itemId), queryFn: () => findShowcase(api, orgId, itemId), staleTime: 10_000 });
  // An archived showcase is gone from the portfolio (a bookmark, the back button, the moment before the pane closes).
  if (!q.data || q.data.status === 'archived')
    return q.isPending ? (
      <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.portfolio.detailLabel')} />
    ) : (
      <StateBlock
        kind={q.isError ? 'error' : 'empty'}
        title={t(q.isError ? 'provider.photos.loadError' : 'provider.photos.notFound')}
        action={q.isError ? <Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button> : undefined}
      />
    );
  return <Showcase {...props} item={q.data} />;
}

function Showcase({ item, orgId, jobId, aiState, missed, pwaUrl, closeHref }: ShowcaseEditorProps & { item: PortfolioItem }) {
  const t = useT();
  const { role } = useActiveBusiness();
  const steps = useShowcaseSteps();
  const state = showcaseState(item);
  const plus = providerMay(role, 'provider.portfolio_publish');
  const appointment = useApiQuery(
    'provider.appointments_get',
    { path: { org_id: orgId, appointment_id: item.appointment_id ?? '' } },
    { enabled: !!item.appointment_id, staleTime: 60_000 },
  );
  const customer = appointment.data?.requester_display ?? t('provider.photos.theCustomer');
  const [view, setView] = useState<'check' | 'send'>('check');
  // Check and Send while the customer was not asked yet; afterwards (asked, approved) the waiting and publish view.
  const open = state === 'draft' && item.customer_consent_status === 'not_required';
  return (
    <article className="cpw-port-editor" aria-labelledby="showcase-title" data-testid="showcase-editor">
      <header className="cpw-port-editor-head">
        <div className="cpw-port-editor-title">
          <h2 id="showcase-title" className="cpw-port-title" dir="auto" lang={item.content_locale}>
            {item.title}
          </h2>
          <StatusChip label={t(`provider.photos.state.${state}`)} tone={showcaseTone(state)} />
          <p className="cpw-caption">{t(`web.portfolio.consent.${item.customer_consent_status}`)}</p>
        </div>
        <ItemActions item={item} orgId={orgId} pwaUrl={pwaUrl} closeHref={closeHref} />
      </header>
      {missed > 0 ? <Banner tone="warn" icon="alert" text={t('web.portfolio.attachFailed', { count: missed })} /> : null}
      <ShowcaseSteps {...steps} current={open && view === 'check' ? 1 : 2} />
      {open && view === 'check' ? (
        <CheckStep item={item} orgId={orgId} jobId={jobId} aiState={aiState} plus={plus} onDone={() => setView('send')} />
      ) : open ? (
        <SendStep item={item} orgId={orgId} customer={customer} onBack={() => setView('check')} />
      ) : (
        <AfterSend item={item} orgId={orgId} customer={customer} plus={plus} />
      )}
    </article>
  );
}

/** Archive (P+) and the public page of a live showcase. */
function ItemActions({ item, orgId, pwaUrl, closeHref }: { item: PortfolioItem; orgId: string; pwaUrl: string; closeHref: string }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { role } = useActiveBusiness();
  const can = itemActions(item);
  const mayArchive = can.archive && providerMay(role, 'provider.portfolio_archive');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // The button that was pressed goes away: the focus moves to what replaces it.
  const ask = (open: boolean) => {
    setConfirm(open);
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(open ? '[data-testid="archive-cancel"]' : '[data-testid="archive"]')?.focus());
  };

  const archive = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.api('provider.portfolio_archive', { path: { org_id: orgId, item_id: item.id } });
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiProblem && (err.code === 'INVALID_TRANSITION' || err.status === 404)) {
        void queryClient.invalidateQueries({ queryKey: ['provider.portfolio_list'] });
        return setError('provider.photos.errors.changed');
      }
      return setError(failure(err));
    }
    await queryClient.invalidateQueries({ queryKey: ['provider.portfolio_list'] });
    router.replace(closeHref);
  };

  if (!mayArchive && !can.view) return null;
  return (
    <div className="cpw-port-item-actions" ref={box}>
      {can.view ? (
        <a className="cpw-link" href={publicShowcaseUrl(pwaUrl, locale, item.id)} target="_blank" rel="noopener" data-testid="view-public">
          {t('web.portfolio.viewPublic')}
        </a>
      ) : null}
      {mayArchive && !confirm ? (
        <Button size="sm" variant="ghost" icon="trash" onClick={() => ask(true)} data-testid="archive">
          {t('web.portfolio.archive')}
        </Button>
      ) : null}
      {mayArchive && confirm ? (
        <div className="cpw-port-confirm" role="group" aria-labelledby="archive-ask">
          <p id="archive-ask" className="cpw-caption">
            {t(item.status === 'published' ? 'web.portfolio.archiveLive' : 'web.portfolio.archiveAsk')}
          </p>
          <Button size="sm" variant="danger" loading={busy} onClick={() => void archive()} data-testid="archive-confirm">
            {t('web.portfolio.archiveConfirm')}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => ask(false)} data-testid="archive-cancel">
            {t('common.actions.cancel')}
          </Button>
        </div>
      ) : null}
      {error ? <p className="cpw-error" role="alert">{t(error)}</p> : null}
    </div>
  );
}

/** The photos' assets (redaction state), polled while a blur runs. */
function useAssets(item: PortfolioItem) {
  const api = useApiClient();
  const ids = photosOf(item).map((m) => m.media_asset_id);
  return useQuery({
    queryKey: ['media.get', 'showcase', item.id, [...ids].sort().join(',')],
    queryFn: () => Promise.all(ids.map((id) => api.api('media.get', { path: { media_id: id } }))),
    refetchInterval: (query) => (query.state.data?.some((a) => a.redaction_status === 'pending') ? 2_000 : false),
  });
}

function CheckStep({
  item,
  orgId,
  jobId,
  aiState,
  plus,
  onDone,
}: {
  item: PortfolioItem;
  orgId: string;
  jobId: string | null;
  aiState: string | null;
  plus: boolean;
  onDone: () => void;
}) {
  const t = useT();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const path = { org_id: orgId, item_id: item.id };
  const photos = photosOf(item);
  const byAttachment = new Map(photos.map((m) => [m.attachment_id, m]));
  const assets = useAssets(item);
  const byAsset = new Map((assets.data ?? []).map((a) => [a.id, a]));

  // The AI composer started by the new form (?job=); its flags land on the photos when it is done.
  const compose = useQuery({
    queryKey: ['ai.showcase_compose', 'job', jobId],
    queryFn: async () => {
      const got = await runInsightJob(api, () => api.api('jobs.get', { path: { job_id: jobId! } }));
      void assets.refetch();
      return got;
    },
    enabled: !!jobId,
    staleTime: Infinity,
    retry: false,
  });
  const [asked, setAsked] = useState<AiInsight | null>(null);
  const [ai, setAi] = useState<'idle' | 'running' | 'off' | 'failed'>(aiState === 'off' ? 'off' : 'idle');
  const draft = captionOf(asked ?? compose.data);
  const checking = (!!jobId && compose.isPending) || ai === 'running';

  // The caption box: the person's text once they touch it, else the saved caption, else the AI draft.
  const [box, setBox] = useState<{ text: string; insightId: string | null } | null>(null);
  const untouched = box === null;
  const text = box?.text ?? item.caption ?? draft?.caption ?? '';
  const insightId = box ? box.insightId : item.caption ? (item.ai_caption_insight_id ?? null) : (draft?.id ?? null);
  const pendingDraft = draft && text.trim() && text !== draft.caption ? draft : null;

  // Tags: the person's choice, else the saved tags, else the AI's words matched to known services.
  const systems = useTaxonomyNodes('service_system');
  const tasks = useTaxonomyNodes('service_task', item.service_system_node_id, true);
  const nodes = [...(systems.data ?? []), ...(tasks.data ?? [])];
  const aiTags = draft ? tagIdsFrom(draft.tags, nodes) : [];
  const [tagChoice, setTagChoice] = useState<string[] | null>(null);
  const tags = tagChoice ?? (item.tag_node_ids?.length ? item.tag_node_ids : aiTags);
  const candidates = [...new Set([item.service_system_node_id, item.service_task_node_id, ...(item.tag_node_ids ?? []), ...aiTags])].filter(
    (id): id is string => !!id && nodes.some((n) => n.id === id),
  );
  const nameOf = (id: string) => nodes.find((n) => n.id === id)?.name.text ?? '';

  // The order: the person's arrangement, else the saved one.
  const [arranged, setArranged] = useState<Record<PhotoRole, string[]> | null>(null);
  const cols = arranged ? keepArranged(arranged, photos) : columnsOf(photos);
  const [moved, setMoved] = useState('');
  const announce = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(announce.current), []);
  const board = useRef<HTMLDivElement>(null);

  // The cover: the person's pick, else the saved one, else the first After in the order shown (what the public page
  // shows when no cover is saved).
  const [cover, setCover] = useState<string | null>(null);
  const savedCover = item.media.find((m) => m.role === 'cover')?.media_asset_id ?? null;
  const firstShown = byAttachment.get(cols.after[0] ?? cols.before[0] ?? '')?.media_asset_id ?? null;
  // A pick whose photo was removed elsewhere no longer counts.
  const picked = cover && photos.some((m) => m.media_asset_id === cover) ? cover : null;
  const coverId = picked ?? savedCover ?? firstShown;
  const [choices, setChoices] = useState<Record<string, RedactionChoice>>({});
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState<'save' | 'next' | null>(null);
  const [saved, setSaved] = useState(false);
  const flagged = (assets.data ?? []).filter((a) => a.redaction_status === 'suggested');

  const arrange = (next: Record<PhotoRole, string[]>, id: string, via?: 'other' | 'earlier' | 'later') => {
    setArranged(next);
    setSaved(false);
    const role: PhotoRole = next.before.includes(id) ? 'before' : 'after';
    const message = t('web.portfolio.arrange.moved', {
      column: t(role === 'before' ? 'provider.photos.before' : 'provider.photos.after'),
      n: next[role].indexOf(id) + 1,
    });
    // Emptied first and filled a moment later, so the same message twice is announced twice.
    setMoved('');
    window.clearTimeout(announce.current);
    announce.current = window.setTimeout(() => setMoved(message), 100);
    requestAnimationFrame(() => {
      // The moved photo keeps the focus on the same move (a move to the other column remounts it); at the end of the
      // column, on its counterpart.
      if (!via) return;
      const moves = board.current?.querySelector<HTMLElement>(`[data-attachment="${CSS.escape(id)}"] .cpw-port-photo-moves`);
      const other = via === 'earlier' ? 'later' : via === 'later' ? 'earlier' : 'other';
      const pick = (m: string) => moves?.querySelector<HTMLButtonElement>(`button[data-move="${m}"]:not(:disabled)`);
      (pick(via) ?? pick(other) ?? pick('other'))?.focus();
    });
  };
  const step = (id: string, move: 'other' | 'earlier' | 'later') => {
    const role: PhotoRole = cols.before.includes(id) ? 'before' : 'after';
    const at = cols[role].indexOf(id);
    if (move === 'other') {
      const to: PhotoRole = role === 'before' ? 'after' : 'before';
      return arrange(movePhoto(cols, id, to, cols[to].length), id, move);
    }
    arrange(movePhoto(cols, id, role, move === 'earlier' ? at - 1 : at + 1), id, move);
  };

  const askAi = async () => {
    setAi('running');
    setError(null);
    try {
      const got = await runInsightJob(api, () => api.api('ai.showcase_compose', { path, body: { locale: item.content_locale } }));
      void assets.refetch();
      if (!captionOf(got)) return setAi('failed');
      setAsked(got);
      setAi('idle');
    } catch (err) {
      setAi(aiOff(err) ? 'off' : 'failed');
    }
  };

  const save = async (then: 'save' | 'next') => {
    setError(null);
    setSaved(false);
    setBusy(then);
    // A staff member's AI caption is refused (INVALID_TRANSITION) until the owner approves it; the reason stays in the
    // server's logs, so it is told from who saved what.
    const caption = captionStep(text, text.trim() ? insightId : null, item);
    const waitsForOwner = !plus && Boolean(caption?.ai_caption_insight_id);
    try {
      // 1. Caption and tags (one PATCH with the item's version), before the attachments change anything.
      const sameTags = JSON.stringify([...tags].sort()) === JSON.stringify([...(item.tag_node_ids ?? [])].sort());
      if (caption || !sameTags)
        await api.api('provider.portfolio_update', {
          path,
          body: { ...(caption ?? {}), ...(sameTags ? {} : { tag_node_ids: tags.slice(0, MAX_TAGS) }) },
          ifMatch: itemEtag(item),
        });
      // 2. The order, as Before/After pairs (each changed photo parks on a key of its own first: attachmentPlan).
      for (const c of attachmentPlan(photos, cols)) {
        const { attachment_id, ...body } = c;
        await api.api('media.attachment_update', { path: { attachment_id }, body });
      }
      // 3. The cover.
      if (coverId && coverId !== savedCover && (savedCover || coverId !== firstShown))
        await api.api('media.attach', {
          body: { media_asset_id: coverId, attached_to: { type: 'portfolio_item', id: item.id }, role: 'cover', display_order: 0 },
        });
      // 4. Blur or keep each flagged photo (Blur unless Keep was picked).
      await Promise.all(
        flagged.map((a) =>
          api.api('media.redaction_decide', {
            path: { media_id: a.id },
            body: { decision: (choices[a.id] ?? 'blur') === 'blur' ? 'apply_suggestions' : 'not_needed' },
          }),
        ),
      );
    } catch (err) {
      // What did save is read again before the next try (the item's version, the photos' keys, decided blurs).
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['provider.portfolio_list'] }), assets.refetch()]);
      setBusy(null);
      if (err instanceof ApiProblem && err.code === 'INVALID_TRANSITION' && waitsForOwner)
        return setError('provider.photos.errors.approvalPending');
      if (
        err instanceof ApiProblem &&
        (err.status === 412 || err.versionMismatch || err.code === 'INVALID_TRANSITION' || err.status === 404)
      ) {
        // Changed elsewhere: what is shown is the reloaded showcase, not the edits made over the old one.
        setBox(null);
        setTagChoice(null);
        setArranged(null);
        setCover(null);
        return setError('provider.photos.errors.changed');
      }
      if (err instanceof ApiProblem && err.fields.some((f) => f.pointer.startsWith('/caption')))
        return setError('provider.photos.errors.caption');
      return setError(failure(err));
    }
    await queryClient.invalidateQueries({ queryKey: ['provider.portfolio_list'] });
    void assets.refetch();
    setArranged(null);
    setBusy(null);
    if (then === 'next') onDone();
    else setSaved(true);
  };

  return (
    <div className="cpw-port-step">
      <section className="cpw-port-section" aria-labelledby="check-photos">
        <h3 id="check-photos" className="cpw-port-label">
          {t('provider.photos.check.title')}
        </h3>
        {checking ? <Banner tone="plain" icon="spark" text={t('provider.photos.check.checking')} /> : null}
        {!checking && flagged.length > 0 ? (
          <Banner tone="warn" icon="alert" text={t('provider.photos.check.flagged', { count: flagged.length })} />
        ) : null}
        {!checking && ai === 'off' && flagged.length === 0 ? <p className="cpw-caption">{t('provider.photos.check.notChecked')}</p> : null}
        <p className="cpw-caption">{t('web.portfolio.arrange.hint')}</p>
        <div ref={board} data-testid="photo-check">
          <PhotoBoard
            cols={cols}
            disabled={!!busy}
            onDrop={(id, to, beforeId) => arrange(moveBefore(cols, id, to, beforeId), id)}
            onStep={step}
            render={(id, role, i) => {
              const m = byAttachment.get(id);
              if (!m) return null;
              const a = byAsset.get(m.media_asset_id);
              const flag = a?.redaction_status === 'suggested';
              return (
                <PhotoCheck
                  src={m.url ?? m.thumbnail_url}
                  alt={t(role === 'before' ? 'provider.photos.check.beforeAlt' : 'provider.photos.check.afterAlt', { n: i + 1 })}
                  roleLabel={t(role === 'before' ? 'provider.photos.check.before' : 'provider.photos.check.after')}
                  flag={
                    flag
                      ? {
                          text: t('provider.photos.check.flag'),
                          blurLabel: t('provider.photos.check.blur'),
                          keepLabel: t('provider.photos.check.keep'),
                          choice: choices[m.media_asset_id] ?? 'blur',
                          onChoice: (c) => setChoices((cur) => ({ ...cur, [m.media_asset_id]: c })),
                          name: `flag-${m.media_asset_id}`,
                          disabled: !!busy,
                        }
                      : undefined
                  }
                  note={a ? noteOf(t, a) : undefined}
                  cover={{
                    label: t('provider.photos.check.cover'),
                    name: `cover-${item.id}`,
                    checked: coverId === m.media_asset_id,
                    onChange: () => setCover(m.media_asset_id),
                    disabled: !!busy,
                  }}
                />
              );
            }}
          />
        </div>
        <p className="cpw-port-status" role="status">
          {moved}
        </p>
      </section>

      <section className="cpw-port-section" aria-labelledby="check-caption">
        <h3 id="check-caption" className="cpw-port-label">
          {t('provider.photos.caption.title')}
        </h3>
        {untouched && !item.caption && draft ? (
          <p className="cpw-caption" data-testid="ai-label">
            <Icon name="spark" size={16} /> {t('provider.photos.caption.aiLabel')}
          </p>
        ) : null}
        <TextField
          multiline
          rows={4}
          label={t('provider.photos.caption.label')}
          hint={t('provider.photos.caption.hint')}
          value={text}
          maxLength={MAX_CAPTION}
          lang={item.content_locale}
          onChange={(e) => {
            const v = e.target.value;
            setSaved(false);
            setBox({ text: v, insightId: v.trim() ? insightId : null });
          }}
        />
        {pendingDraft ? (
          <div className="cpw-port-draft" data-testid="ai-pending">
            <p className="cpw-caption">{t('provider.photos.caption.aiReady')}</p>
            <p className="cpw-text-body" dir="auto" lang={item.content_locale}>
              {pendingDraft.caption}
            </p>
            <div>
              <Button size="sm" variant="secondary" onClick={() => setBox({ text: pendingDraft.caption, insightId: pendingDraft.id })}>
                {t('provider.photos.caption.useDraft')}
              </Button>
            </div>
          </div>
        ) : null}
        {ai !== 'off' ? (
          <div>
            <Button
              size="sm"
              variant="ghost"
              icon="spark"
              loading={ai === 'running'}
              disabled={checking && ai !== 'running'}
              onClick={() => void askAi()}
            >
              {t(draft ? 'provider.photos.caption.again' : 'provider.photos.caption.ask')}
            </Button>
          </div>
        ) : null}
        {ai === 'failed' ? <p className="cpw-caption">{t('provider.photos.caption.aiFailed')}</p> : null}
        {ai === 'off' ? <p className="cpw-caption">{t('provider.photos.caption.aiOff')}</p> : null}
      </section>

      {candidates.length > 0 ? (
        <section className="cpw-port-section" aria-labelledby="check-tags">
          <h3 id="check-tags" className="cpw-port-label">
            {t('provider.photos.tags')}
          </h3>
          <div className="cpw-port-chips" role="group" aria-labelledby="check-tags">
            {candidates.map((id) => (
              <Chip
                key={id}
                selected={tags.includes(id)}
                onClick={() => {
                  setSaved(false);
                  setTagChoice(tags.includes(id) ? tags.filter((x) => x !== id) : [...tags, id].slice(0, MAX_TAGS));
                }}
              >
                {nameOf(id)}
              </Chip>
            ))}
          </div>
        </section>
      ) : null}

      {error ? <Banner tone="danger" text={t(error)} /> : null}
      <p className="cpw-port-status cpw-port-saved" role="status">
        {saved ? t('web.portfolio.saved') : ''}
      </p>
      <div className="cpw-port-actions">
        <Button
          variant="primary"
          loading={busy === 'next'}
          disabled={checking || !assets.data || busy === 'save'}
          onClick={() => void save('next')}
          data-testid="check-next"
        >
          {t('provider.photos.check.next')}
        </Button>
        <Button
          variant="secondary"
          loading={busy === 'save'}
          disabled={checking || !assets.data || busy === 'next'}
          onClick={() => void save('save')}
          data-testid="save-draft"
        >
          {t('web.portfolio.saveDraft')}
        </Button>
      </div>
    </div>
  );
}

function noteOf(t: Translate, a: MediaAsset): string | undefined {
  switch (a.redaction_status) {
    case 'pending':
      return t('provider.photos.check.blurring');
    case 'completed':
      return t('provider.photos.check.blurred');
    case 'failed':
      return t('web.portfolio.blurFailed');
    default:
      return undefined;
  }
}

function SendStep({ item, orgId, customer, onBack }: { item: PortfolioItem; orgId: string; customer: string; onBack: () => void }) {
  const t = useT();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const assets = useAssets(item);
  const gate = assets.data ? redactionGate(assets.data) : 'pending';
  const photos = photosOf(item);
  const cover = item.media.find((m) => m.media_asset_id === coverOf(item));
  const coverSrc = cover?.url ?? cover?.thumbnail_url ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const ask = async () => {
    setError(null);
    if (!item.appointment_id) return setError('web.portfolio.noVisit');
    setBusy(true);
    // The server's word on the photos first: the customer sees them as they are now.
    const fresh = await assets.refetch();
    if (!fresh.data || redactionGate(fresh.data) !== 'ok') {
      setBusy(false);
      return setError('provider.photos.send.notReady');
    }
    try {
      await api.api('provider.portfolio_consent_request', { path: { org_id: orgId, item_id: item.id }, body: { appointment_id: item.appointment_id } });
    } catch (err) {
      if (!(err instanceof ApiProblem && err.code === 'DUPLICATE')) {
        setBusy(false);
        return setError(failure(err));
      }
    }
    await queryClient.invalidateQueries({ queryKey: ['provider.portfolio_list'] });
    setBusy(false);
  };

  return (
    <div className="cpw-port-step">
      <section className="cpw-port-preview" aria-labelledby="send-preview">
        <h3 id="send-preview" className="cpw-port-label">
          {t('provider.photos.send.preview')}
        </h3>
        {coverSrc ? (
          // eslint-disable-next-line @next/next/no-img-element -- a signed image of the business's own photo
          <img className="cpw-port-cover" src={coverSrc} alt={t('provider.photos.send.coverAlt')} />
        ) : null}
        {item.caption ? (
          <p className="cpw-text-body" dir="auto" lang={item.content_locale}>
            {item.caption}
          </p>
        ) : null}
        <p className="cpw-caption">{t('provider.photos.count', { count: photos.length })}</p>
      </section>
      {gate === 'pending' ? <Banner tone="plain" icon="info" text={t('provider.photos.send.blurring')} /> : null}
      {gate === 'failed' || gate === 'undecided' ? (
        <Banner tone="warn" icon="alert" text={t(gate === 'failed' ? 'provider.photos.send.blurFailed' : 'provider.photos.send.undecided')} />
      ) : null}
      <p className="cpw-text-body">{t('provider.photos.send.explain', { name: customer })}</p>
      {error ? <Banner tone="danger" text={t(error)} /> : null}
      <div className="cpw-port-actions">
        <Button variant="primary" loading={busy} disabled={gate !== 'ok'} onClick={() => void ask()} data-testid="send-ask">
          {t('provider.photos.send.ask', { name: customer })}
        </Button>
        <Button variant="ghost" onClick={onBack} disabled={busy}>
          {t('provider.photos.send.backToCheck')}
        </Button>
      </div>
    </div>
  );
}

const OUTCOME_TEXT: Record<Exclude<PublishOutcome['kind'], 'consent'>, MessageKey> = {
  noPhotos: 'provider.photos.errors.noPhotosPublish',
  photosNotReady: 'provider.photos.errors.photosNotReady',
  forbidden: 'provider.photos.errors.forbidden',
  changed: 'provider.photos.errors.changed',
  offline: 'provider.photos.errors.offline',
  failed: 'provider.photos.errors.failed',
};

/** Waiting for customer, Being reviewed, Live, Declined. */
function AfterSend({ item, orgId, customer, plus }: { item: PortfolioItem; orgId: string; customer: string; plus: boolean }) {
  const t = useT();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const state = showcaseState(item);
  const [busy, setBusy] = useState<'publish' | 'ask' | null>(null);
  const [note, setNote] = useState<MessageKey | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);
  const path = { org_id: orgId, item_id: item.id };

  const publish = async () => {
    setBusy('publish');
    setError(null);
    try {
      const next = await api.api('provider.portfolio_publish', { path });
      queryClient.setQueryData(itemKey(orgId, item.id), next);
      void queryClient.invalidateQueries({ queryKey: ['provider.portfolio_list'] });
    } catch (err) {
      const o = publishOutcome(err);
      if (o.kind === 'consent') setNote('provider.photos.wait.notYet');
      else {
        setError(OUTCOME_TEXT[o.kind]);
        if (o.kind === 'changed') void queryClient.invalidateQueries({ queryKey: ['provider.portfolio_list'] });
      }
    }
    setBusy(null);
  };

  const askAgain = async () => {
    if (!item.appointment_id) return;
    setBusy('ask');
    setError(null);
    try {
      await api.api('provider.portfolio_consent_request', { path, body: { appointment_id: item.appointment_id } });
      setNote('provider.photos.wait.askedAgain');
    } catch (err) {
      if (err instanceof ApiProblem && err.code === 'DUPLICATE') setNote('provider.photos.wait.stillOpen');
      else setError(failure(err));
    }
    setBusy(null);
  };

  if (state === 'live') return <Banner tone="success" icon="check" text={t('provider.photos.live')} />;
  if (state === 'being_reviewed') return <Banner tone="info" icon="info" text={t('provider.photos.reviewing')} />;
  if (state === 'declined')
    return <Banner tone="warn" icon="info" text={t(item.status === 'rejected' ? 'web.portfolio.rejected' : 'provider.photos.withdrawn')} />;
  return (
    <div className="cpw-port-step">
      {item.customer_consent_status === 'granted' ? (
        <Banner tone="success" icon="check" text={t('provider.photos.wait.approved', { name: customer })} />
      ) : (
        <Banner tone="info" icon="info" text={t('provider.photos.wait.text', { name: customer })} />
      )}
      <p className="cpw-port-status" role="status">
        {note ? t(note, { name: customer }) : ''}
      </p>
      {error ? <Banner tone="danger" text={t(error)} /> : null}
      {plus ? (
        <div className="cpw-port-actions">
          <Button variant="primary" loading={busy === 'publish'} onClick={() => void publish()} data-testid="publish">
            {t('provider.photos.wait.publish')}
          </Button>
          {note === 'provider.photos.wait.notYet' && item.appointment_id ? (
            <Button variant="secondary" loading={busy === 'ask'} onClick={() => void askAgain()} data-testid="ask-again">
              {t('provider.photos.wait.askAgain')}
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="cpw-caption">{t('provider.photos.wait.staff')}</p>
      )}
    </div>
  );
}
