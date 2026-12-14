// Posts and the media library of the provider Web UI (provider plan PP8b, P-PORT-03 and T4): pure rules. The posts
// form (PostWrite: the type, its conditional fields, the lengths the server checks), what a post's status shows, the
// errors the post operations return as messages, and the library: there is no media list operation, so the library
// is assembled from the photos of the showcases and posts, each with the places it is used.
import type { MediaAttachmentView, PortfolioItem, Post, PostWrite } from '@carpal/api-contracts';
import type { StatusTone } from '@carpal/business-ui';
import type { ApiClient } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';
import type { MessageKey } from '@/lib/i18n/keys';
import { LIMIT, MAX_PAGES } from './model';

export const POST_TYPES = [
  'showcase',
  'job_completion',
  'availability',
  'seasonal_advice',
  'special_offer',
  'educational_tip',
  'community_event',
] as const satisfies readonly PostWrite['post_type'][];
export type PostType = (typeof POST_TYPES)[number];

/** Types that must link a showcase (PostWrite C: showcase and job_completion). */
export const LINKED_TYPES: readonly PostType[] = ['showcase', 'job_completion'];
export const VISIBILITIES = ['public', 'unlisted', 'private'] as const satisfies readonly PostWrite['visibility'][];

/** PostWrite lengths: title Str<3,140>, body Text<3000> of at least 10 characters, media List<20>. */
export const MAX_POST_TITLE = 140;
export const MAX_POST_BODY = 3000;
export const MIN_POST_BODY = 10;
export const MAX_POST_MEDIA = 20;

/** The form as the page keeps it (strings for the date inputs, '' for nothing chosen). */
export interface PostForm {
  post_type: PostType;
  title: string;
  body: string;
  portfolio_item_id: string;
  offer_valid_until: string;
  event_starts_at: string;
  comments_enabled: boolean;
  visibility: PostWrite['visibility'];
}

export type PostField = 'title' | 'body' | 'portfolio_item_id' | 'offer_valid_until' | 'event_starts_at' | 'photos';
export type PostErrors = Partial<Record<PostField, MessageKey>>;

export const emptyPostForm = (): PostForm => ({
  post_type: 'educational_tip',
  title: '',
  body: '',
  portfolio_item_id: '',
  offer_valid_until: '',
  event_starts_at: '',
  comments_enabled: true,
  visibility: 'public',
});

/** A local "YYYY-MM-DDTHH:mm" for a datetime-local input, from an instant. */
export function localDateTime(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function formOf(p: Post): PostForm {
  return {
    post_type: (POST_TYPES as readonly string[]).includes(p.post_type) ? (p.post_type as PostType) : 'educational_tip',
    title: p.title ?? '',
    body: p.body,
    portfolio_item_id: p.portfolio_item_id ?? '',
    offer_valid_until: p.offer_valid_until ?? '',
    event_starts_at: p.event_starts_at ? localDateTime(p.event_starts_at) : '',
    comments_enabled: p.comments_enabled,
    visibility: p.visibility,
  };
}

/** What the form breaks before anything is sent (the server checks the same; its field errors map back too). */
/** Characters as the server counts them (code points, so an emoji is one). */
export const chars = (s: string) => [...s].length;

export function postErrors(f: PostForm, today: string, savedTitle = false): PostErrors {
  const e: PostErrors = {};
  const title = chars(f.title.trim());
  if (title && (title < 3 || title > MAX_POST_TITLE)) e.title = 'web.posts.errors.title';
  // posts.update keeps a field it is not sent (no way to clear it): a saved title can be changed, not removed.
  else if (!title && savedTitle) e.title = 'web.posts.errors.titleKept';
  const body = chars(f.body.trim());
  if (body < MIN_POST_BODY || body > MAX_POST_BODY) e.body = 'web.posts.errors.body';
  if (LINKED_TYPES.includes(f.post_type) && !f.portfolio_item_id) e.portfolio_item_id = 'web.posts.errors.showcase';
  if (f.post_type === 'special_offer') {
    if (!f.offer_valid_until) e.offer_valid_until = 'web.posts.errors.offer';
    else if (f.offer_valid_until < today) e.offer_valid_until = 'web.posts.errors.offerPast';
  }
  if (f.post_type === 'community_event' && (!f.event_starts_at || Number.isNaN(Date.parse(f.event_starts_at))))
    e.event_starts_at = 'web.posts.errors.event';
  return e;
}

/** The body sent to posts.create and posts.update: the type's own fields only. `locale` is the post's language
 * (a saved post keeps its own; a new one takes the screen's). */
export function postWrite(f: PostForm, locale: string): PostWrite {
  const title = f.title.trim();
  return {
    post_type: f.post_type,
    ...(title ? { title } : {}),
    body: f.body.trim(),
    content_locale: locale === 'fa' ? 'fa' : 'en',
    ...(LINKED_TYPES.includes(f.post_type) && f.portfolio_item_id ? { portfolio_item_id: f.portfolio_item_id } : {}),
    ...(f.post_type === 'special_offer' && f.offer_valid_until ? { offer_valid_until: f.offer_valid_until } : {}),
    ...(f.post_type === 'community_event' && f.event_starts_at ? { event_starts_at: new Date(f.event_starts_at).toISOString() } : {}),
    comments_enabled: f.comments_enabled,
    visibility: f.visibility,
  };
}

/** The server's field errors (422 pointers) on the form's fields. */
export function fieldErrorsOf(err: unknown): PostErrors {
  const e: PostErrors = {};
  if (!(err instanceof ApiProblem)) return e;
  for (const x of err.fields) {
    if (x.pointer.startsWith('/title')) e.title = 'web.posts.errors.title';
    else if (x.pointer.startsWith('/body')) e.body = 'web.posts.errors.body';
    else if (x.pointer.startsWith('/portfolio_item_id')) e.portfolio_item_id = 'web.posts.errors.showcase';
    else if (x.pointer.startsWith('/offer_valid_until')) e.offer_valid_until = 'web.posts.errors.offer';
    else if (x.pointer.startsWith('/event_starts_at')) e.event_starts_at = 'web.posts.errors.event';
  }
  return e;
}

/** The ETag of a post (Meta.version), for posts.update. */
export const postEtag = (p: Pick<Post, 'version'>) => `"v${p.version}"`;

export type PostState = 'draft' | 'in_review' | 'published' | 'hidden';

/** The status a post shows: a draft whose text waits for review reads "In review". */
export function postState(p: Pick<Post, 'status' | 'moderation_status'>): PostState {
  if (p.status === 'published') return 'published';
  if (p.status === 'hidden') return 'hidden';
  return p.moderation_status === 'approved' ? 'draft' : 'in_review';
}

export const postTone = (s: PostState): StatusTone =>
  s === 'published' ? 'success' : s === 'hidden' ? 'danger' : s === 'in_review' ? 'signal' : 'neutral';

/** Drafts first, then the newest. Removed posts are not listed. */
export function postOrder<T extends Pick<Post, 'status' | 'updated_at'>>(items: readonly T[]): T[] {
  return items
    .filter((p) => p.status !== 'removed')
    .sort(
      (a, b) => Number(a.status === 'published') - Number(b.status === 'published') || Date.parse(b.updated_at) - Date.parse(a.updated_at),
    );
}

/**
 * The server refused the body and stored that answer under the Idempotency-Key: the next attempt needs a new key.
 * A lost answer (status 0), a 5xx, a timeout, rate limiting or a request in progress keep it, so resending cannot
 * create the post twice. A reused key (another body was stored under it) takes a new one too, or the form could never
 * save again; the list is read again and the form says the post may already be saved.
 */
export function refused(err: unknown): boolean {
  return (
    err instanceof ApiProblem &&
    err.status >= 400 &&
    err.status < 500 &&
    err.status !== 408 &&
    err.status !== 429 &&
    err.code !== 'IDEMPOTENCY_IN_PROGRESS'
  );
}

/** A picture to show for an attachment: a video without a thumbnail has none. */
export const thumbOf = (m: { media_type: string; thumbnail_url?: string | null; url?: string | null }) =>
  m.thumbnail_url ?? (m.media_type === 'image' ? (m.url ?? null) : null);

/** The community flag is off: posts.* answer 403 FEATURE_DISABLED. */
export const communityOff = (err: unknown) => err instanceof ApiProblem && err.code === 'FEATURE_DISABLED';

/** The message of a failed post operation. */
export function postProblem(err: unknown): MessageKey {
  if (!(err instanceof ApiProblem)) return 'web.posts.errors.failed';
  if (err.code === 'FEATURE_DISABLED') return 'web.posts.off';
  if (err.code === 'CONSENT_REQUIRED') return 'web.posts.errors.consent';
  if (err.code === 'MEDIA_NOT_READY') return 'web.posts.errors.mediaNotReady';
  // The problem carries no detail: a hidden post offers no Publish, so a refused publish is the text in review.
  if (err.code === 'INVALID_TRANSITION') return 'web.posts.errors.moderation';
  if (err.code === 'IDEMPOTENCY_KEY_REUSED') return 'web.posts.errors.maybeSaved';
  if (err.status === 412 || err.versionMismatch || err.status === 404) return 'web.posts.errors.changed';
  if (err.status === 403) return 'web.posts.errors.forbidden';
  if (err.code === 'NETWORK') return 'web.posts.errors.offline';
  return 'web.posts.errors.failed';
}

/** Every post of the organization (up to MAX_PAGES pages), for the library and the showcase links. */
export async function allPosts(api: ApiClient, orgId: string): Promise<Post[]> {
  const items: Post[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await api.api('posts.org_list', { path: { org_id: orgId }, query: { limit: LIMIT, ...(cursor ? { cursor } : {}) } });
    items.push(...page.items);
    if (!page.next_cursor) break;
    cursor = page.next_cursor;
  }
  return items;
}

/** Where a library photo is used. */
export interface PhotoUse {
  kind: 'showcase' | 'post';
  id: string;
  title: string;
  role: MediaAttachmentView['role'];
}

export interface LibraryPhoto {
  assetId: string;
  mediaType: MediaAttachmentView['media_type'];
  thumb: string | null;
  uses: PhotoUse[];
  /** The newest change of a showcase or post that uses it (for the order). */
  updated: number;
}

/**
 * The library: every photo of the showcases (archived ones left out) and posts (removed ones left out), once per
 * asset, with each place it is used (a cover repeats a photo of the same showcase and is not a second use), newest first.
 */
export function libraryOf(
  showcases: readonly Pick<PortfolioItem, 'id' | 'title' | 'status' | 'media' | 'updated_at'>[],
  posts: readonly Pick<Post, 'id' | 'title' | 'body' | 'status' | 'media' | 'updated_at'>[],
): LibraryPhoto[] {
  const by = new Map<string, LibraryPhoto>();
  const add = (kind: PhotoUse['kind'], id: string, title: string, updated: string, m: MediaAttachmentView) => {
    const at = Date.parse(updated) || 0;
    const p = by.get(m.media_asset_id) ?? { assetId: m.media_asset_id, mediaType: m.media_type, thumb: null, uses: [], updated: at };
    p.thumb ??= thumbOf(m);
    p.updated = Math.max(p.updated, at);
    const same = p.uses.find((u) => u.kind === kind && u.id === id);
    if (!same) p.uses.push({ kind, id, title, role: m.role });
    else if (same.role === 'cover') same.role = m.role;
    by.set(m.media_asset_id, p);
  };
  for (const s of showcases) if (s.status !== 'archived') for (const m of s.media) add('showcase', s.id, s.title, s.updated_at, m);
  for (const p of posts)
    if (p.status !== 'removed') for (const m of p.media) add('post', p.id, p.title ?? p.body.slice(0, 60), p.updated_at, m);
  return [...by.values()].sort((a, b) => b.updated - a.updated || a.assetId.localeCompare(b.assetId));
}

export const LIBRARY_FILTERS = ['all', 'showcases', 'posts'] as const;
export type LibraryFilter = (typeof LIBRARY_FILTERS)[number];
export const isLibraryFilter = (v: string | null): v is LibraryFilter => !!v && (LIBRARY_FILTERS as readonly string[]).includes(v);

/** Photos shown at once in the library grid (each needs its own media.get for its statuses). */
export const LIBRARY_PAGE = 24;
