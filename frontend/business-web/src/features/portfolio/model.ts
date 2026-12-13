// Portfolio of the provider Web UI (provider plan PP8.T1-T2, P-PORT-01..02): pure rules of the list and the showcase
// editor. Copied from pwa/src/features/provider/photos-model.ts (PW7: status, pairing, the first title, finding one
// item, the redaction gate, the caption step, publish outcomes) with the jobs ready for photos (pwa model.ts) and what
// the desktop adds: moving photos between Before and After (drag and drop or the keyboard), the address of a live
// showcase on the public site, and what Archive may do.
import type { Appointment, MediaAsset, MediaAttachmentView, PortfolioItem, RedactionStatus } from '@carpal/api-contracts';
import type { ShowcaseState } from '@carpal/business-ui';
import type { ApiClient } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';

/** One page of the lists the portfolio reads. */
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

/** The status a showcase shows: Draft, Waiting for customer, Being reviewed, Live, Declined. */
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

/** Completed visits without a showcase (PRV-OQ-06; pwa model.ts jobsReadyForPhotos). */
export function jobsReadyForPhotos<A extends Pick<Appointment, 'id' | 'status'>>(
  closed: readonly A[],
  portfolio: readonly { appointment_id?: string | null; status?: string }[],
): A[] {
  const shown = new Set(portfolio.filter((p) => p.status !== 'archived').map((p) => p.appointment_id).filter(Boolean));
  return closed.filter((a) => a.status === 'completed' && !shown.has(a.id));
}

export interface PairedPhoto {
  media_asset_id: string;
  role: 'before' | 'after';
  pair_group_key: string;
  display_order: number;
}

/**
 * Before/After pairs (the order the photos are in): the n-th Before with the n-th After under one pair key. A photo
 * without a partner keeps its own key (media.attach needs one for before/after).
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

/** Every showcase of the business (the pages read one by one, MAX_PAGES at most): one per visit is checked on all. */
export async function allShowcases(api: ApiClient, orgId: string): Promise<PortfolioItem[]> {
  const items: PortfolioItem[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await api.api('provider.portfolio_list', {
      path: { org_id: orgId },
      query: { limit: LIMIT, ...(cursor ? { cursor } : {}) },
    });
    items.push(...page.items);
    if (!page.next_cursor) break;
    cursor = page.next_cursor;
  }
  return items;
}

/** The image photos of a showcase in their order (cover attachments repeat one of them). */
export const photosOf = (p: Pick<PortfolioItem, 'media'>) =>
  p.media
    .filter((m) => (m.role === 'before' || m.role === 'after') && m.media_type === 'image')
    .sort((a, b) => a.display_order - b.display_order);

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

export type PhotoRole = 'before' | 'after';

/** The photos' attachment ids by column, in order. */
export function columnsOf(photos: readonly Pick<MediaAttachmentView, 'attachment_id' | 'role'>[]): Record<PhotoRole, string[]> {
  return {
    before: photos.filter((m) => m.role === 'before').map((m) => m.attachment_id),
    after: photos.filter((m) => m.role === 'after').map((m) => m.attachment_id),
  };
}

/**
 * The person's arrangement over the photos as they are now: photos removed elsewhere drop out, photos added elsewhere
 * join the end of their column, so every live photo has a place in the save.
 */
export function keepArranged(
  arranged: Record<PhotoRole, readonly string[]>,
  photos: readonly Pick<MediaAttachmentView, 'attachment_id' | 'role'>[],
): Record<PhotoRole, string[]> {
  const live = new Set(photos.map((m) => m.attachment_id));
  const placed = new Set([...arranged.before, ...arranged.after]);
  const now = columnsOf(photos.filter((m) => !placed.has(m.attachment_id)));
  return {
    before: [...arranged.before.filter((id) => live.has(id)), ...now.before],
    after: [...arranged.after.filter((id) => live.has(id)), ...now.after],
  };
}

/**
 * Moves one photo to a column at a place (drag and drop, or the keyboard's Move to Before/After and Earlier/Later). The
 * index is clamped; a photo moved within its own column changes only its place.
 */
export function movePhoto(cols: Record<PhotoRole, readonly string[]>, id: string, to: PhotoRole, index: number): Record<PhotoRole, string[]> {
  const next: Record<PhotoRole, string[]> = { before: cols.before.filter((x) => x !== id), after: cols.after.filter((x) => x !== id) };
  const at = Math.max(0, Math.min(index, next[to].length));
  next[to].splice(at, 0, id);
  return next;
}

/** A drop: the photo goes before another one in a column, or to the end of the column (beforeId null). */
export function moveBefore(
  cols: Record<PhotoRole, readonly string[]>,
  id: string,
  to: PhotoRole,
  beforeId: string | null,
): Record<PhotoRole, string[]> {
  if (beforeId === id) return { before: [...cols.before], after: [...cols.after] };
  const rest = cols[to].filter((x) => x !== id);
  const at = beforeId ? rest.indexOf(beforeId) : -1;
  return movePhoto(cols, id, to, at < 0 ? rest.length : at);
}

export interface AttachmentChange {
  attachment_id: string;
  role: PhotoRole;
  pair_group_key: string;
  display_order: number;
}

/**
 * The media.attachment_update calls that bring the showcase to the arranged columns: the photos paired again (n-th
 * Before with n-th After) and numbered; only attachments whose role, pair key or place changed are sent.
 */
export function attachmentChanges(
  photos: readonly Pick<MediaAttachmentView, 'attachment_id' | 'role' | 'pair_group_key' | 'display_order'>[],
  cols: Record<PhotoRole, readonly string[]>,
): AttachmentChange[] {
  const byId = new Map(photos.map((m) => [m.attachment_id, m]));
  return pairPhotos(cols.before, cols.after)
    .map((p) => ({ attachment_id: p.media_asset_id, role: p.role, pair_group_key: p.pair_group_key, display_order: p.display_order }))
    .filter((c) => {
      const m = byId.get(c.attachment_id);
      return !!m && (m.role !== c.role || m.pair_group_key !== c.pair_group_key || m.display_order !== c.display_order);
    });
}

export type AttachmentCall = { attachment_id: string } & Partial<Omit<AttachmentChange, 'attachment_id'>>;

/**
 * The calls in the order they are sent. A photo's (pair key, role) is unique among a showcase's live photos
 * (media_attachments_pair_uq) and each call is its own transaction, so a move that takes a key another photo still
 * holds, or a swap, would be refused. Every changed photo first parks on a key of its own (t-<attachment id>), then
 * takes its place.
 */
export function attachmentPlan(
  photos: readonly Pick<MediaAttachmentView, 'attachment_id' | 'role' | 'pair_group_key' | 'display_order'>[],
  cols: Record<PhotoRole, readonly string[]>,
): AttachmentCall[] {
  const changes = attachmentChanges(photos, cols);
  if (changes.length < 2) return changes;
  // The parking call already sets the final role and place ((role, t-<id>) cannot clash), so a save stopped half way
  // leaves only keys to finish, never a shuffled order.
  return [...changes.map((c) => ({ ...c, pair_group_key: parkKey(c.attachment_id) })), ...changes];
}

export const parkKey = (attachmentId: string) => `t-${attachmentId}`;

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
 * What a refused provider.portfolio_publish means. CONSENT_REQUIRED does not say whether the customer has not answered
 * yet, declined or let the request expire (problem detail stays in the server's logs, SEC-OUT-5; PRV-BR-19), so all
 * three are treated alike.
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

/** The public page of a live showcase on the consumer site (W-PUB-05, /<locale>/post/<id>). */
export const publicShowcaseUrl = (pwaUrl: string, locale: string, id: string) =>
  `${pwaUrl.replace(/\/$/, '')}/${locale}/post/${encodeURIComponent(id)}`;

/** The P-PORT-01 actions an item offers: Archive (unpublish or delete, one server action) and the public page. */
export function itemActions(p: ItemState): { archive: boolean; view: boolean } {
  return { archive: p.status !== 'archived', view: p.status === 'published' };
}
