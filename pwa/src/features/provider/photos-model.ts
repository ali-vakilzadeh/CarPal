// Before/after showcases of CarPal Workshop (provider plan PW7, PW-PHO-01..04): pure rules of the photos screens —
// the status a showcase shows, Before/After pairing, the first title, finding one item (there is no
// provider.portfolio_get, PRV-BR-14), the redaction gate before the customer is asked, the caption save step and what
// a refused publish means (the consent answer is read from CONSENT_REQUIRED, PRV-BR-19).
import type { MediaAsset, PortfolioItem, RedactionStatus } from '@carpal/api-contracts';
import type { ShowcaseState } from '@carpal/business-ui';
import type { ApiClient } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';

/** One page of the lists the photos screens read. */
export const LIMIT = 50;
/** Pages read to find one showcase (no single-item read, PRV-BR-14). */
export const MAX_PAGES = 10;
/** Photos per showcase (PW-PHO-02: up to 10, Before and After together). */
export const MAX_PHOTOS = 10;
/** Caption length (PortfolioWrite.caption Text<1000>). */
export const MAX_CAPTION = 1000;
/** Title length (PortfolioWrite.title Str<3,140>). */
export const MAX_TITLE = 140;
/** Tags (PortfolioWrite.tag_node_ids Set ≤ 20). */
export const MAX_TAGS = 20;

export const SHOWCASE_FILTERS = ['all', 'draft', 'waiting_for_customer', 'being_reviewed', 'live', 'declined'] as const;
export type ShowcaseFilter = (typeof SHOWCASE_FILTERS)[number];
export const isShowcaseFilter = (v: string | null): v is ShowcaseFilter => !!v && (SHOWCASE_FILTERS as readonly string[]).includes(v);

type ItemState = Pick<PortfolioItem, 'status' | 'customer_consent_status'>;

/** The status a showcase shows (PW-PHO-01): Draft, Waiting for customer, Being reviewed, Live, Declined. */
export function showcaseState(p: ItemState): ShowcaseState {
  if (p.status === 'published') return 'live';
  if (p.status === 'pending_review') return 'being_reviewed';
  if (p.status === 'rejected' || p.customer_consent_status === 'withdrawn') return 'declined';
  if (p.customer_consent_status === 'requested') return 'waiting_for_customer';
  return 'draft';
}

/** Showcases first that wait on the business, then the rest, newest first; archived ones are left out. */
export function showcaseOrder<T extends ItemState & Pick<PortfolioItem, 'updated_at'>>(items: readonly T[]): T[] {
  const rank: Record<ShowcaseState, number> = { draft: 0, declined: 1, waiting_for_customer: 2, being_reviewed: 3, live: 4 };
  return items
    .filter((p) => p.status !== 'archived')
    .sort((a, b) => rank[showcaseState(a)] - rank[showcaseState(b)] || Date.parse(b.updated_at) - Date.parse(a.updated_at));
}

export interface PairedPhoto {
  media_asset_id: string;
  role: 'before' | 'after';
  pair_group_key: string;
  display_order: number;
}

/**
 * Before/After pairs (PW-PHO-03 "AI pairs"; the order the photos were added): the n-th Before with the n-th After
 * under one pair key. A photo without a partner keeps its own key (media.attach needs one for before/after).
 */
export function pairPhotos(before: readonly string[], after: readonly string[]): PairedPhoto[] {
  const out: PairedPhoto[] = [];
  const n = Math.max(before.length, after.length);
  for (let i = 0; i < n; i++) {
    const key = `pair-${i + 1}`;
    if (before[i]) out.push({ media_asset_id: before[i]!, role: 'before', pair_group_key: key, display_order: out.length });
    if (after[i]) out.push({ media_asset_id: after[i]!, role: 'after', pair_group_key: key, display_order: out.length });
  }
  return out;
}

/** The first title of a showcase: the work, then the car (Str<3,140>). */
export function defaultTitle(work: string | null | undefined, vehicle: string | null | undefined, fallback: string): string {
  const t = [work?.trim(), vehicle?.trim()].filter(Boolean).join(' · ') || fallback;
  return t.length > MAX_TITLE ? t.slice(0, MAX_TITLE - 1).trimEnd() + '…' : t;
}

/** A day (YYYY-MM-DD) from a timestamp, never after today (PortfolioWrite.job_date must not be in the future). */
export function jobDateOf(at: string | null | undefined, now: number): string {
  const t = at ? Math.min(Date.parse(at), now) : now;
  return new Date(Number.isFinite(t) ? t : now).toISOString().slice(0, 10);
}

/** One showcase by id, paging through provider.portfolio_list (PRV-BR-14 fallback); null when not found. */
export async function findShowcase(api: ApiClient, orgId: string, id: string): Promise<PortfolioItem | null> {
  let cursor: string | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await api.api('provider.portfolio_list', {
      path: { org_id: orgId },
      query: { limit: LIMIT, ...(cursor ? { cursor } : {}) },
    });
    const hit = page.items.find((p) => p.id === id);
    if (hit) return hit;
    if (!page.next_cursor) return null;
    cursor = page.next_cursor;
  }
  return null;
}

/** The image photos of a showcase (cover attachments repeat one of them). */
export const photosOf = (p: Pick<PortfolioItem, 'media'>) =>
  p.media.filter((m) => (m.role === 'before' || m.role === 'after') && m.media_type === 'image');

/** The cover's asset: the cover attachment, else the first After, else the first photo. */
export function coverOf(p: Pick<PortfolioItem, 'media'>): string | null {
  const cover = p.media.find((m) => m.role === 'cover');
  if (cover) return cover.media_asset_id;
  const photos = photosOf(p);
  return (photos.find((m) => m.role === 'after') ?? photos[0])?.media_asset_id ?? null;
}

export const coverThumb = (p: Pick<PortfolioItem, 'media'>): string | null => {
  const id = coverOf(p);
  const m = p.media.find((x) => x.media_asset_id === id);
  return m?.thumbnail_url ?? m?.url ?? null;
};

/** Where the photos' plate-and-face check stands: every photo decided and done ('ok') or what is missing. */
export type RedactionGate = 'ok' | 'undecided' | 'pending' | 'failed';

const DONE: ReadonlySet<RedactionStatus> = new Set(['not_needed', 'completed']);

export function redactionGate(assets: readonly Pick<MediaAsset, 'redaction_status'>[]): RedactionGate {
  if (assets.some((a) => a.redaction_status === 'failed')) return 'failed';
  if (assets.some((a) => a.redaction_status === 'suggested')) return 'undecided';
  if (assets.some((a) => !DONE.has(a.redaction_status))) return 'pending';
  return 'ok';
}

/**
 * The caption the save sends (PortfolioRules): a caption drawn from the AI draft cites its insight (ai_approved: the
 * person's save is the approval, SEC-AI-3); the person's own words are manual. The insight is sent only when it is
 * not saved already. Null when nothing changed.
 */
export function captionStep(
  text: string,
  insightId: string | null,
  saved: Pick<PortfolioItem, 'caption' | 'caption_source' | 'ai_caption_insight_id'>,
): { caption: string; caption_source: 'manual' | 'ai_approved'; ai_caption_insight_id?: string } | null {
  const caption = text.trim().slice(0, MAX_CAPTION);
  const source = insightId ? 'ai_approved' : 'manual';
  if (!caption) return null;
  if (
    caption === (saved.caption ?? '') &&
    source === (saved.caption_source ?? 'manual') &&
    (insightId ?? null) === (saved.ai_caption_insight_id ?? null)
  )
    return null;
  return {
    caption,
    caption_source: source,
    ...(insightId && insightId !== saved.ai_caption_insight_id ? { ai_caption_insight_id: insightId } : {}),
  };
}

/** Taxonomy nodes the AI's tag words name (case and spacing ignored); other words are dropped. */
export function tagIdsFrom(words: readonly string[], nodes: readonly { id: string; name: { text: string } }[]): string[] {
  const norm = (s: string) => s.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
  const byName = new Map(nodes.map((n) => [norm(n.name.text), n.id]));
  const out: string[] = [];
  for (const w of words) {
    const id = byName.get(norm(w));
    if (id && !out.includes(id)) out.push(id);
  }
  return out.slice(0, MAX_TAGS);
}

export type PublishOutcome = {
  kind: 'consent' | 'noPhotos' | 'photosNotReady' | 'forbidden' | 'changed' | 'offline' | 'failed';
};

/**
 * What a refused provider.portfolio_publish means for the person. CONSENT_REQUIRED does not say whether the customer
 * has not answered yet, declined or let the request expire: the server keeps problem detail to its logs (SEC-OUT-5) and
 * the item records no answer (PRV-BR-19), so the Workshop treats all three alike.
 */
export function publishOutcome(err: unknown): PublishOutcome {
  if (!(err instanceof ApiProblem)) return { kind: 'failed' };
  if (err.code === 'CONSENT_REQUIRED') return { kind: 'consent' };
  if (err.code === 'PUBLISH_REQUIREMENTS_UNMET') return { kind: 'noPhotos' };
  if (err.code === 'MEDIA_NOT_READY') return { kind: 'photosNotReady' };
  if (err.code === 'INVALID_TRANSITION' || err.status === 404 || err.status === 412) return { kind: 'changed' };
  if (err.status === 403) return { kind: 'forbidden' };
  if (err.code === 'NETWORK') return { kind: 'offline' };
  return { kind: 'failed' };
}

/** The If-Match of a portfolio item (provider.portfolio_update is ETAG; there is no GET to fill the cache). */
export const itemEtag = (p: Pick<PortfolioItem, 'version'>) => `"v${p.version}"`;
