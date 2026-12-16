// Review rules without React for the provider Web UI (PP9; P-REV-01, -02, -04; Docs/11 Ch.8). Copied from
// pwa/src/features/provider/replies-model.ts (PW5: PW-RPL-01, -02, -04): the inbox tabs and filters, the reply state
// of a review, how a reply is saved so the backend records ai_assisted and edited_after_ai truthfully, the AI risk
// note, and the approval request's days left and answer. Added here: the stars filter (reviews.org_list takes one exact
// rating; Negative, Positive, Flagged, the confirmation labels and the service category have no server filter, so the
// page does not offer them). The server decides access (PRV-GD-03): replies and approvals are P+, the inbox is P*.
import type { AiInsight, OrgReview, ReviewApprovalView, ReviewResponse } from '@carpal/api-contracts';

/** Contract limits (Docs/40 ReviewResponseWrite.response_text, review_approvals.answer note). */
export const MAX_REPLY = 3000;
export const MAX_APPROVAL_NOTE = 500;
export const LIMIT = 50;
const DAY = 86_400_000;

// ---------------------------------------------------------------- inbox

/** Page tabs: the inbox (P-REV-01), then disputes, invitations and the summary (PP10). No Comments tab: the comment operations of PW6 do not exist yet (PRV-BR-01, -02). */
export const REPLY_TABS = ['reviews', 'approvals', 'disputes', 'invitations', 'summary'] as const;
export type ReplyTab = (typeof REPLY_TABS)[number];
export const isReplyTab = (v: string | null): v is ReplyTab => !!v && (REPLY_TABS as readonly string[]).includes(v);

/** Review filters: "Needs reply" first (P-REV-01 "Needs response"), then all reviews (published and removed). */
export const REVIEW_FILTERS = ['needs_reply', 'all'] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];
export const isReviewFilter = (v: string | null): v is ReviewFilter => !!v && (REVIEW_FILTERS as readonly string[]).includes(v);

/** The star ratings the inbox can filter by (reviews.org_list `rating`, one exact value). */
export const STARS = [5, 4, 3, 2, 1] as const;
export type Stars = (typeof STARS)[number];
export function starsOf(v: string | null): Stars | null {
  const n = Number(v);
  return (STARS as readonly number[]).includes(n) ? (n as Stars) : null;
}

/**
 * The reviews.org_list query of a filter and an optional star rating. "Needs reply" asks for published reviews without
 * a reply, as the dashboard's Replies tile does.
 */
export function reviewsQuery(
  filter: ReviewFilter,
  stars: Stars | null = null,
): { status?: 'published'; has_response?: boolean; rating?: Stars; limit: number } {
  const base = filter === 'needs_reply' ? { status: 'published' as const, has_response: false, limit: LIMIT } : { limit: LIMIT };
  return stars ? { ...base, rating: stars } : base;
}

export type ReplyState = 'removed' | 'draft' | 'replied' | 'none';

/**
 * Where a review stands for the shop: removed by CarPal (read-only), a reply draft waiting (also over a published
 * reply that is being changed), replied, or no reply yet.
 */
export function replyState(r: Pick<OrgReview, 'status' | 'response' | 'response_draft'>): ReplyState {
  if (r.status !== 'published') return 'removed';
  if (r.response_draft) return 'draft';
  if (r.response) return 'replied';
  return 'none';
}

/** Whole days since a time (0 on the day itself). */
export const daysSince = (iso: string, now: number) => Math.max(0, Math.floor((now - Date.parse(iso)) / DAY));

/** Reviews that still need a reply first, then the others; each group keeps the server's order (newest first). */
export function needsReplyFirst<T extends Pick<OrgReview, 'status' | 'response' | 'response_draft'>>(items: readonly T[]): T[] {
  const rank = (r: T) => ({ none: 0, draft: 1, replied: 2, removed: 3 })[replyState(r)];
  return items
    .map((r, i) => ({ r, i }))
    .sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i)
    .map((x) => x.r);
}

/** The first characters of a text for a card (the card clamps to three lines; this keeps the DOM small). */
export const excerpt = (text: string, max = 220) => {
  const chars = [...text.trim()];
  return chars.length > max ? `${chars.slice(0, max).join('').trimEnd()}…` : chars.join('');
};

/** What a review was about, for cards and the reply header: task, else system. */
export const workOf = (r: { service_system: { text: string } | null; service_task: { text: string } | null }) =>
  r.service_task?.text ?? r.service_system?.text ?? null;

/** "BMW 3 Series (E90)" from the review's taxonomy vehicle. */
export function reviewVehicle(v: OrgReview['vehicle']): string | null {
  if (!v) return null;
  return [v.brand.text, v.model.text, v.series ? `(${v.series.text})` : null].filter(Boolean).join(' ');
}

// ---------------------------------------------------------------- reply

/** The reply as last saved on the server (the review's response_draft). */
export interface SavedReply {
  id: string;
  version: number;
  text: string;
  insightId: string | null;
}

export const savedReply = (d: ReviewResponse | null | undefined): SavedReply | null =>
  d ? { id: d.id, version: d.version, text: d.response_text, insightId: d.ai_draft_insight_id ?? null } : null;

/** The same text to the server, which trims and NFC-normalizes what it stores. */
export const sameText = (a: string, b: string) => a.normalize('NFC').trim() === b.normalize('NFC').trim();

export type SaveStep = 'create' | 'recreate' | 'update' | 'none';

/**
 * How to save the text in the box (PW5.T3) so that the backend's AI marks stay true (Docs/11 Ch.8: "recorded as
 * AI-assisted and edited"):
 *   - nothing saved yet → create, with the AI draft's insight id when the text started from one (the server compares
 *     the text with the draft and sets edited_after_ai itself);
 *   - the box started from another AI draft than the saved one → recreate (delete the draft, create it again), since
 *     an update cannot change ai_draft_insight_id and publishing approves the insight the reply points at;
 *   - the text changed since the last save → update (the server marks an AI-assisted reply as edited on every update);
 *   - otherwise nothing: publishing an untouched AI draft must not record it as edited.
 */
export function saveStep(saved: SavedReply | null, current: { text: string; insightId: string | null }): SaveStep {
  if (!saved) return 'create';
  if (current.insightId && current.insightId !== saved.insightId) return 'recreate';
  if (!sameText(current.text, saved.text)) return 'update';
  return 'none';
}

// ---------------------------------------------------------------- reply box

/** An AI draft waiting for the person's choice, because the box held their own words. */
export interface PendingDraft {
  insight: AiInsight;
  text: string;
  tone: ReplyTone | null;
}

/**
 * The reply box. `base` is the server's draft the box was loaded from or last saved as: saving, If-Match and deleting
 * go by it and never by a draft that a refetch brought in, so a colleague's newer draft is not overwritten unseen.
 */
export interface ReplyBox {
  base: ReviewResponse | null;
  text: string;
  /** The AI draft the text started from, its insight when asked here, and its text as it came. */
  insightId: string | null;
  insight: AiInsight | null;
  aiUsed: boolean;
  lastAiText: string | null;
  pending: PendingDraft | null;
  /** A draft someone else saved while this box held other words: the person chooses before anything is saved. */
  theirs: ReviewResponse | null;
}

/** The box as a server draft fills it; empty without one. */
export const boxOf = (d: ReviewResponse | null): ReplyBox => ({
  base: d,
  text: d?.response_text ?? '',
  insightId: d?.ai_draft_insight_id ?? null,
  insight: null,
  aiUsed: !!d?.ai_assisted,
  lastAiText: null,
  pending: null,
  theirs: null,
});

export const sameDraft = (a: ReviewResponse | null, b: ReviewResponse | null) =>
  a === b || (!!a && !!b && a.id === b.id && a.version === b.version);

/** True when the box holds something the server does not have. */
export const isTouched = (b: ReplyBox) =>
  b.pending !== null || !sameText(b.text, b.base?.response_text ?? '') || b.insightId !== (b.base?.ai_draft_insight_id ?? null);

/**
 * The box after the server's draft was read again. An untouched box follows the server. A touched one keeps its
 * words: another draft then waits in `theirs`, and a draft that is gone leaves the words as a new, unsaved reply.
 */
export function reconcileBox(b: ReplyBox, live: ReviewResponse | null): ReplyBox {
  // The same draft, or an older answer that arrived after this box saved a newer version.
  if (sameDraft(live, b.base) || (live && b.base && live.id === b.base.id && live.version < b.base.version))
    return b.theirs ? { ...b, theirs: null } : b;
  if (!isTouched(b)) return boxOf(live);
  if (!live) return { ...b, base: null, theirs: null };
  // The same words: this box's own save whose answer was lost.
  if (sameText(live.response_text, b.text)) return { ...b, base: live, insightId: live.ai_draft_insight_id ?? null, theirs: null };
  return { ...b, theirs: live };
}

/** "Keep my text": the next save replaces the draft the person has now seen. */
export const keepMine = (b: ReplyBox): ReplyBox => ({ ...b, base: b.theirs ?? b.base, theirs: null });

/** Puts an AI draft in the box. */
export const withAiDraft = (b: ReplyBox, p: PendingDraft): ReplyBox => ({
  ...b,
  text: p.text,
  insight: p.insight,
  insightId: p.insight.id,
  lastAiText: p.text,
  aiUsed: true,
  pending: null,
});

/** A new AI draft: into an empty box or over an untouched earlier AI draft, else it waits beside the person's words. */
export const offerAiDraft = (b: ReplyBox, p: PendingDraft): ReplyBox =>
  !b.text.trim() || b.text === b.lastAiText ? withAiDraft(b, p) : { ...b, pending: p };

/** Language of a reply's text: Persian letters → fa, Latin letters → en, else the fallback. */
export function textLocale(text: string, fallback: 'en' | 'fa'): 'en' | 'fa' {
  if (/[؀-ۿ]/.test(text)) return 'fa';
  if (/[A-Za-z]/.test(text)) return 'en';
  return fallback;
}

/**
 * The text to send, or null when it is blank. Sent as typed (not trimmed): the server compares it with the AI draft's
 * own text to set edited_after_ai, so an untouched draft must reach it unchanged.
 */
export const replyText = (text: string) => (text.trim() ? text : null);

export const REPLY_TONES = ['friendly', 'formal', 'brief'] as const;
export type ReplyTone = (typeof REPLY_TONES)[number];

/** The AI draft's text and tone from an insight of type review_response_draft; null for anything else. */
export function draftOf(insight: AiInsight | null): { text: string; tone: ReplyTone | null } | null {
  if (!insight || insight.insight_type !== 'review_response_draft') return null;
  const p = insight.structured_payload as { draft_text?: unknown; tone?: unknown } | null;
  // Kept as the server stored it (see replyText).
  const text = typeof p?.draft_text === 'string' ? p.draft_text : '';
  if (!text.trim()) return null;
  const tone = (REPLY_TONES as readonly unknown[]).includes(p?.tone) ? (p!.tone as ReplyTone) : null;
  return { text, tone };
}

export type RiskFlag = 'legal' | 'safety' | 'privacy';

/**
 * The AI risk note's flags (P-REV-02 "Flag high-risk review"; Docs/11 Ch.8 "No liability or legal sensitivity
 * detected"): the AI draft's safety_flags and the saved reply's sensitivity_flags, in one order. null when there is
 * no AI draft and no saved flag: then no note is shown (never "nothing detected" without an AI check).
 */
export function riskFlags(
  insight: Pick<AiInsight, 'safety_flags'> | null,
  saved: Pick<ReviewResponse, 'sensitivity_flags'> | null,
): RiskFlag[] | null {
  const out = new Set<RiskFlag>();
  for (const f of insight?.safety_flags ?? []) {
    if (f === 'legal_sensitive') out.add('legal');
    if (f === 'safety_critical') out.add('safety');
    if (f === 'privacy_sensitive') out.add('privacy');
  }
  for (const f of saved?.sensitivity_flags ?? []) out.add(f);
  if (!insight && out.size === 0) return null;
  return (['legal', 'safety', 'privacy'] as const).filter((f) => out.has(f));
}

// ---------------------------------------------------------------- approval

/** Days left before no answer counts as no objection (P-REV-04: 7 days); 0 on the last day. */
export const daysLeft = (dueAt: string, now: number) => Math.max(0, Math.ceil((Date.parse(dueAt) - now) / DAY));

/** The answer's body: the contract's values only; the note only when it says something (minLength 1). */
export function approvalBody(answer: 'confirmed' | 'rejected', note: string): { answer: 'confirmed' | 'rejected'; note?: string } {
  const n = note.trim().slice(0, MAX_APPROVAL_NOTE);
  return n ? { answer, note: n } : { answer };
}

/** "Suspension · Control arm replacement" from the approval's visit context. */
export function approvalWork(v: ReviewApprovalView['visit_context']): string | null {
  const parts = [v.service_system?.text, v.service_task?.text].filter((x): x is string => !!x);
  return parts.length ? parts.join(' · ') : null;
}

export const approvalVehicle = (v: ReviewApprovalView['visit_context']) =>
  v.vehicle ? `${v.vehicle.brand.text} ${v.vehicle.model.text}` : null;

/** At most this many pages of review_approvals.list are read to find one approval (PRV-BR-15 fallback). */
export const MAX_APPROVAL_PAGES = 10;

/**
 * One approval by its review id (PRV-BR-15 fallback): pages through review_approvals.list, which lists only the
 * approvals still waiting. null = not waiting any more (answered, expired, decided) or a wrong link.
 */
export async function findApproval(
  page: (cursor: string | undefined) => Promise<{ items: ReviewApprovalView[]; next_cursor: string | null }>,
  reviewId: string,
): Promise<ReviewApprovalView | null> {
  let cursor: string | undefined;
  for (let i = 0; i < MAX_APPROVAL_PAGES; i++) {
    const p = await page(cursor);
    const hit = p.items.find((a) => a.review_id === reviewId);
    if (hit) return hit;
    if (!p.next_cursor) return null;
    cursor = p.next_cursor;
  }
  return null;
}
