'use client';
// PW-PHO-03 Check and caption, PW-PHO-04 Send for customer approval (provider plan PW7.T5, T6) at
// /<locale>/provider/photos/<id>. There is no single-item read: the showcase is found in the list (PRV-BR-14).
//
// Check: each Before/After photo with its plate-and-face flag. The AI check (ai.showcase_compose, started once by
// PW-PHO-02 after every photo was attached, ?job=) marks photos with redaction_status 'suggested'; such a photo is
// blurred unless the person picks Keep (Blur is the default, Keep is an explicit choice). With the AI off nothing is
// flagged and a line says the photos were not checked. The caption: the person's own words, or the AI draft in the box
// as a labelled draft that never replaces what they wrote; saving it is the approval (ai_approved, SEC-AI-3). A staff
// member's AI caption waits for the owner's approval (INVALID_TRANSITION; the reason is not sent, SEC-OUT-5). Tags are taxonomy chips
// (the AI's words matched to known services); the cover photo is a 'cover' attachment.
//
// Send: the preview and "Ask <customer> to approve" (provider.portfolio_consent_request with the visit), enabled only
// when every photo's redaction is decided and done on the server — the customer's consent page shows the photos as
// they are. Then Waiting for customer: an owner or manager taps Publish once the customer approves. A refused Publish
// (CONSENT_REQUIRED) does not say whether the customer has not answered, declined or let the request expire (problem
// detail stays in the server's logs, the item records no answer: PRV-BR-19), so Ask again sits beside Publish and a
// request still open comes back DUPLICATE ("still waiting"). Publishing
// sends the showcase to CarPal's check (Being reviewed), then Live. Sharing to the feed stays in the Web UI.
import type { AiInsight, InsightPayload_showcase_caption, MediaAsset, PortfolioItem } from '@carpal/api-contracts';
import { PhotoCheck, ShowcaseSteps, StateBlock, StatusChip, showcaseTone, type RedactionChoice } from '@carpal/business-ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { Chip } from '@/components/ds/chip';
import { Icon } from '@/components/ds/icon';
import { TextField } from '@/components/ds/text-field';
import { SkeletonCard } from '@/components/shell/skeleton';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient, useApiQuery } from '@/lib/api/query';
import { useTaxonomyNodes } from '@/lib/config/taxonomy';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { aiOff, runInsightJob } from './ai-job';
import { useActiveBusiness } from './context';
import { isPlus, workshopPath } from './model';
import { useShowcaseSteps } from './photo-new';
import {
  MAX_CAPTION,
  MAX_TAGS,
  captionStep,
  coverOf,
  findShowcase,
  itemEtag,
  photosOf,
  publishOutcome,
  redactionGate,
  showcaseState,
  tagIdsFrom,
  type PublishOutcome,
} from './photos-model';

const itemKey = (orgId: string, id: string) => ['provider.portfolio_list', 'item', orgId, id] as const;

function captionOf(i: AiInsight | null | undefined): { id: string; caption: string; tags: string[] } | null {
  if (!i || i.insight_type !== 'showcase_caption' || !i.structured_payload) return null;
  const p = i.structured_payload as InsightPayload_showcase_caption;
  return p.caption ? { id: i.id, caption: p.caption.slice(0, MAX_CAPTION), tags: p.tags ?? [] } : null;
}

export function WorkshopShowcase({ itemId, jobId, aiState }: { itemId: string; jobId?: string | null; aiState?: string | null }) {
  const t = useT();
  const locale = useLocale();
  const api = useApiClient();
  const { orgId } = useActiveBusiness();
  const q = useQuery({ queryKey: itemKey(orgId, itemId), queryFn: () => findShowcase(api, orgId, itemId), staleTime: 10_000 });
  const back = (
    <Link href={workshopPath(locale, 'photos')} className="pwa-link pwa-ws-back">
      <Icon name="back" size={20} /> {t('provider.photos.back')}
    </Link>
  );
  if (!q.data)
    return q.isPending ? (
      <SkeletonCard lines={8} />
    ) : (
      <div className="pwa-ws-page">
        {back}
        <StateBlock
          kind={q.isError ? 'error' : 'empty'}
          title={t(q.isError ? 'provider.photos.loadError' : 'provider.photos.notFound')}
          action={q.isError ? <Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button> : undefined}
        />
      </div>
    );
  return <Showcase item={q.data} orgId={orgId} back={back} jobId={jobId ?? null} aiState={aiState ?? null} />;
}

function Showcase({
  item,
  orgId,
  back,
  jobId,
  aiState,
}: {
  item: PortfolioItem;
  orgId: string;
  back: ReactNode;
  jobId: string | null;
  aiState: string | null;
}) {
  const t = useT();
  const business = useActiveBusiness();
  const steps = useShowcaseSteps();
  const state = showcaseState(item);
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
    <div className="pwa-ws-page pwa-stack">
      {back}
      <header className="pwa-stack-xs">
        <h1 className="pwa-ws-title" dir="auto" lang={item.content_locale}>
          {item.title}
        </h1>
        <StatusChip label={t(`provider.photos.state.${state}`)} tone={showcaseTone(state)} />
      </header>
      <ShowcaseSteps {...steps} current={open && view === 'check' ? 1 : 2} />
      {open && view === 'check' ? (
        <CheckStep item={item} orgId={orgId} jobId={jobId} aiState={aiState} plus={isPlus(business)} onDone={() => setView('send')} />
      ) : open ? (
        <SendStep item={item} orgId={orgId} customer={customer} onBack={() => setView('check')} />
      ) : (
        <AfterSend item={item} orgId={orgId} customer={customer} plus={isPlus(business)} />
      )}
    </div>
  );
}

/** The photos' assets (redaction state), polled while a blur runs. */
function useAssets(item: PortfolioItem) {
  const api = useApiClient();
  const ids = photosOf(item).map((m) => m.media_asset_id);
  return useQuery({
    queryKey: ['media.get', 'showcase', item.id, ids.join(',')],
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
  const assets = useAssets(item);
  const byId = new Map((assets.data ?? []).map((a) => [a.id, a]));

  // The AI check started by PW-PHO-02 (?job=); its flags land on the photos when it is done.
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

  const [cover, setCover] = useState<string | null>(null);
  const coverId = cover ?? coverOf(item);
  const [choices, setChoices] = useState<Record<string, RedactionChoice>>({});
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const flagged = (assets.data ?? []).filter((a) => a.redaction_status === 'suggested');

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

  const next = async () => {
    setError(null);
    setBusy(true);
    // A staff member's AI caption is refused (INVALID_TRANSITION) until the owner approves it; the reason stays in the
    // server's logs, so it is told from who saved what.
    const caption = captionStep(text, text.trim() ? insightId : null, item);
    const waitsForOwner = !plus && Boolean(caption?.ai_caption_insight_id);
    try {
      // 1. Caption and tags (one PATCH with the item's version).
      const sameTags = JSON.stringify([...tags].sort()) === JSON.stringify([...(item.tag_node_ids ?? [])].sort());
      if (caption || !sameTags)
        await api.api('provider.portfolio_update', {
          path,
          body: { ...(caption ?? {}), ...(sameTags ? {} : { tag_node_ids: tags.slice(0, MAX_TAGS) }) },
          ifMatch: itemEtag(item),
        });
      // 2. The cover.
      if (coverId && !item.media.some((m) => m.role === 'cover' && m.media_asset_id === coverId) && coverId !== coverOf(item))
        await api.api('media.attach', {
          body: { media_asset_id: coverId, attached_to: { type: 'portfolio_item', id: item.id }, role: 'cover', display_order: 0 },
        });
      // 3. Blur or keep each flagged photo (Blur unless Keep was picked).
      await Promise.all(
        flagged.map((a) =>
          api.api('media.redaction_decide', {
            path: { media_id: a.id },
            body: { decision: (choices[a.id] ?? 'blur') === 'blur' ? 'apply_suggestions' : 'not_needed' },
          }),
        ),
      );
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiProblem && err.code === 'INVALID_TRANSITION' && waitsForOwner)
        return setError('provider.photos.errors.approvalPending');
      if (
        err instanceof ApiProblem &&
        (err.status === 412 || err.versionMismatch || err.code === 'INVALID_TRANSITION' || err.status === 404)
      ) {
        void queryClient.invalidateQueries({ queryKey: ['provider.portfolio_list'] });
        return setError('provider.photos.errors.changed');
      }
      if (err instanceof ApiProblem && err.fields.some((f) => f.pointer.startsWith('/caption')))
        return setError('provider.photos.errors.caption');
      return setError(
        err instanceof ApiProblem && err.status === 403
          ? 'provider.photos.errors.forbidden'
          : err instanceof ApiProblem && err.code === 'NETWORK'
            ? 'provider.photos.errors.offline'
            : 'provider.photos.errors.failed',
      );
    }
    await queryClient.invalidateQueries({ queryKey: ['provider.portfolio_list'] });
    void assets.refetch();
    setBusy(false);
    onDone();
  };

  return (
    <div className="pwa-stack">
      <section className="pwa-stack-sm" aria-labelledby="check-photos">
        <h2 id="check-photos" className="pwa-text-label m-0">
          {t('provider.photos.check.title')}
        </h2>
        {checking ? <Banner tone="plain" icon="spark" text={t('provider.photos.check.checking')} /> : null}
        {!checking && flagged.length > 0 ? (
          <Banner tone="warn" icon="alert" text={t('provider.photos.check.flagged', { count: flagged.length })} />
        ) : null}
        {!checking && ai === 'off' && flagged.length === 0 ? (
          <p className="pwa-text-caption m-0">{t('provider.photos.check.notChecked')}</p>
        ) : null}
        <div className="pwa-ws-photo-grid" data-testid="photo-check">
          {photos.map((m, i) => {
            const a = byId.get(m.media_asset_id);
            const flag = a?.redaction_status === 'suggested';
            return (
              <PhotoCheck
                key={m.attachment_id}
                src={m.url ?? m.thumbnail_url}
                alt={t(m.role === 'before' ? 'provider.photos.check.beforeAlt' : 'provider.photos.check.afterAlt', { n: i + 1 })}
                roleLabel={t(m.role === 'before' ? 'provider.photos.check.before' : 'provider.photos.check.after')}
                flag={
                  flag
                    ? {
                        text: t('provider.photos.check.flag'),
                        blurLabel: t('provider.photos.check.blur'),
                        keepLabel: t('provider.photos.check.keep'),
                        choice: choices[m.media_asset_id] ?? 'blur',
                        onChoice: (c) => setChoices((cur) => ({ ...cur, [m.media_asset_id]: c })),
                        name: `flag-${m.media_asset_id}`,
                        disabled: busy,
                      }
                    : undefined
                }
                note={a ? noteOf(t, a) : undefined}
                cover={{
                  label: t('provider.photos.check.cover'),
                  name: `cover-${item.id}`,
                  checked: coverId === m.media_asset_id,
                  onChange: () => setCover(m.media_asset_id),
                  disabled: busy,
                }}
              />
            );
          })}
        </div>
      </section>

      <section className="pwa-stack-sm" aria-labelledby="check-caption">
        <h2 id="check-caption" className="pwa-text-label m-0">
          {t('provider.photos.caption.title')}
        </h2>
        {untouched && !item.caption && draft ? (
          <p className="pwa-text-caption m-0" data-testid="ai-label">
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
            setBox({ text: v, insightId: v.trim() ? insightId : null });
          }}
        />
        {pendingDraft ? (
          <div className="pwa-card pwa-stack-xs" data-testid="ai-pending">
            <p className="pwa-text-caption m-0">{t('provider.photos.caption.aiReady')}</p>
            <p className="pwa-text-body m-0" dir="auto" lang={item.content_locale}>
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
        {ai === 'failed' ? <p className="pwa-text-caption m-0">{t('provider.photos.caption.aiFailed')}</p> : null}
        {ai === 'off' ? <p className="pwa-text-caption m-0">{t('provider.photos.caption.aiOff')}</p> : null}
      </section>

      {candidates.length > 0 ? (
        <section className="pwa-stack-sm" aria-labelledby="check-tags">
          <h2 id="check-tags" className="pwa-text-label m-0">
            {t('provider.photos.tags')}
          </h2>
          <div className="pwa-inline-buttons" role="group" aria-labelledby="check-tags">
            {candidates.map((id) => (
              <Chip
                key={id}
                selected={tags.includes(id)}
                onClick={() => setTagChoice(tags.includes(id) ? tags.filter((x) => x !== id) : [...tags, id].slice(0, MAX_TAGS))}
              >
                {nameOf(id)}
              </Chip>
            ))}
          </div>
        </section>
      ) : null}

      {error ? <Banner tone="danger" text={t(error)} /> : null}
      <div className="pwa-sticky-actions">
        <Button variant="primary" loading={busy} disabled={checking || !assets.data} onClick={() => void next()} data-testid="check-next">
          {t('provider.photos.check.next')}
        </Button>
      </div>
    </div>
  );
}

function noteOf(t: ReturnType<typeof useT>, a: MediaAsset): string | undefined {
  switch (a.redaction_status) {
    case 'pending':
      return t('provider.photos.check.blurring');
    case 'completed':
      return t('provider.photos.check.blurred');
    case 'failed':
      return t('provider.photos.check.blurFailed');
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const ask = async () => {
    setError(null);
    if (!item.appointment_id) return setError('provider.photos.errors.noVisit');
    setBusy(true);
    // The server's word on the photos first: the customer sees them as they are now.
    const fresh = await assets.refetch();
    if (!fresh.data || redactionGate(fresh.data) !== 'ok') {
      setBusy(false);
      return setError('provider.photos.send.notReady');
    }
    try {
      await api.api('provider.portfolio_consent_request', {
        path: { org_id: orgId, item_id: item.id },
        body: { appointment_id: item.appointment_id },
      });
    } catch (err) {
      if (!(err instanceof ApiProblem && err.code === 'DUPLICATE')) {
        setBusy(false);
        return setError(
          err instanceof ApiProblem && err.status === 403
            ? 'provider.photos.errors.forbidden'
            : err instanceof ApiProblem && err.status === 429
              ? 'provider.photos.errors.tooMany'
              : err instanceof ApiProblem && err.code === 'NETWORK'
                ? 'provider.photos.errors.offline'
                : 'provider.photos.errors.failed',
        );
      }
    }
    await queryClient.invalidateQueries({ queryKey: ['provider.portfolio_list'] });
    setBusy(false);
  };

  return (
    <div className="pwa-stack">
      <section className="pwa-card pwa-stack-sm" aria-labelledby="send-preview">
        <h2 id="send-preview" className="pwa-text-label m-0">
          {t('provider.photos.send.preview')}
        </h2>
        {(cover?.url ?? cover?.thumbnail_url) ? (
          // eslint-disable-next-line @next/next/no-img-element -- a signed image of the business's own photo
          <img className="pwa-ws-showcase-cover" src={(cover.url ?? cover.thumbnail_url)!} alt={t('provider.photos.send.coverAlt')} />
        ) : null}
        {item.caption ? (
          <p className="pwa-text-body m-0" dir="auto" lang={item.content_locale}>
            {item.caption}
          </p>
        ) : null}
        <p className="pwa-text-caption m-0">{t('provider.photos.count', { count: photos.length })}</p>
      </section>
      {gate === 'pending' ? <Banner tone="plain" icon="info" text={t('provider.photos.send.blurring')} /> : null}
      {gate === 'failed' || gate === 'undecided' ? (
        <Banner
          tone="warn"
          icon="alert"
          text={t(gate === 'failed' ? 'provider.photos.send.blurFailed' : 'provider.photos.send.undecided')}
        />
      ) : null}
      <p className="pwa-text-body m-0">{t('provider.photos.send.explain', { name: customer })}</p>
      {error ? <Banner tone="danger" text={t(error)} /> : null}
      <div className="pwa-sticky-actions">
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
      else setError(err instanceof ApiProblem && err.status === 429 ? 'provider.photos.errors.tooMany' : 'provider.photos.errors.failed');
    }
    setBusy(null);
  };

  if (state === 'live') return <Banner tone="success" icon="check" text={t('provider.photos.live')} />;
  if (state === 'being_reviewed') return <Banner tone="info" icon="info" text={t('provider.photos.reviewing')} />;
  if (state === 'declined')
    return (
      <Banner tone="warn" icon="info" text={t(item.status === 'rejected' ? 'provider.photos.rejected' : 'provider.photos.withdrawn')} />
    );
  return (
    <div className="pwa-stack">
      {item.customer_consent_status === 'granted' ? (
        <Banner tone="success" icon="check" text={t('provider.photos.wait.approved', { name: customer })} />
      ) : (
        <Banner tone="info" icon="info" text={t('provider.photos.wait.text', { name: customer })} />
      )}
      {note ? <Banner tone="plain" icon="info" text={t(note, { name: customer })} /> : null}
      {error ? <Banner tone="danger" text={t(error)} /> : null}
      {plus ? (
        <div className="pwa-sticky-actions">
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
        <p className="pwa-text-caption m-0">{t('provider.photos.wait.staff')}</p>
      )}
    </div>
  );
}
