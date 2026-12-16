// Rules without React for part 2 of the reviews (PP10; P-REV-03, -05; Docs/11 Ch.8): flagging a review and asking
// CarPal to step in (disputes.create), what a dispute's page may show and offer, the AI review summary
// (ai.review_insights) and the invitations CarPal sent for the shop's visits.
import type { AiInsight, Dispute, DisputeCreate, DisputeStatus, ReviewInvitation } from '@carpal/api-contracts';
import type { StatusTone } from '@carpal/business-ui';

const DAY = 86_400_000;

// ---------------------------------------------------------------- disputes

/** Contract limits (Docs/40 DisputeCreate.reason after trimming, DisputeReply). */
export const MIN_REASON = 10;
export const MAX_REASON = 2000;
export const MAX_ANSWER = 4000;
export const MAX_EVIDENCE = 5;

/** What a business may raise about a review (disputes.create, target review). */
export const FLAG_TYPES = [
  'fake_review',
  'inaccurate_review',
  'mediation_request',
] as const satisfies readonly DisputeCreate['dispute_type'][];
export type FlagType = (typeof FLAG_TYPES)[number];

/** Counted as the server counts: code points after trimming. */
export const reasonShort = (text: string) => [...text.trim()].length < MIN_REASON;

export const isOpenDispute = (status: DisputeStatus) => status === 'open' || status === 'in_mediation';

const DISPUTE_TONE: Record<DisputeStatus, StatusTone> = {
  open: 'signal',
  in_mediation: 'accent',
  resolved_upheld: 'success',
  resolved_rejected: 'neutral',
  withdrawn: 'neutral',
};

/**
 * The words and tone of a dispute's state. For a refused approval the server's "upheld" publishes the customer's review
 * (marked as disputed) and "rejected" keeps it unpublished, so those two read as what they do, never as
 * "accepted" or "not accepted" (Docs/40 disputes; the admin console does the same).
 */
export function disputeState(d: Pick<Dispute, 'status' | 'dispute_type'>) {
  const { status } = d;
  if (d.dispute_type === 'review_approval_objection' && (status === 'resolved_upheld' || status === 'resolved_rejected'))
    return {
      status: `web.reviews.disputes.objection.status.${status}`,
      about: `web.reviews.disputes.objection.about.${status}`,
      tone: status === 'resolved_rejected' ? 'success' : 'neutral',
    } as const;
  return {
    status: `web.reviews.disputes.status.${status}`,
    about: `web.reviews.disputes.about.${status}`,
    tone: DISPUTE_TONE[status],
  } as const;
}

/**
 * The review a dispute may link to. Never for a refused approval: its review is not published and the business must
 * not see its words or rating (P-REV-04).
 */
export const linkedReview = (d: Pick<Dispute, 'target' | 'dispute_type'>): string | null =>
  d.target.type === 'review' && d.dispute_type !== 'review_approval_objection' ? d.target.id : null;

/**
 * Whether taking a dispute back is offered. Not for a refused approval: only the decision on that dispute settles the
 * review, and after a withdrawal CarPal could no longer publish it.
 */
export const mayWithdraw = (d: Pick<Dispute, 'status' | 'dispute_type'>) =>
  isOpenDispute(d.status) && d.dispute_type !== 'review_approval_objection';

/** The open dispute this business raised about a review, when the read list holds it. */
export const openDisputeOf = (items: readonly Dispute[], reviewId: string): Dispute | null =>
  items.find((d) => linkedReview(d) === reviewId && isOpenDispute(d.status)) ?? null;

// ---------------------------------------------------------------- AI review summary

export const PERIODS = [30, 90, 365] as const;
export type Period = (typeof PERIODS)[number];

/** The last `days` days up to today as the server counts them (UTC dates, both ends included). */
export function periodOf(days: Period, now: number): { from: string; to: string } {
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: iso(now - (days - 1) * DAY), to: iso(now) };
}

export type Sentiment = 'positive' | 'negative' | 'neutral';
export interface ReviewSummary {
  reviews: number;
  average: number | null;
  themes: Record<Sentiment, { label: string; count: number }[]>;
  suggestions: string[];
}

/** "wait-time" → "wait time": the contract has no label operation for review tags. */
export const tagLabel = (key: string) => key.replace(/[-_.]+/g, ' ').trim();

/** The summary in an insight of type review_theme; null for anything else. Themes are the most mentioned first. */
export function summaryOf(insight: AiInsight | null): ReviewSummary | null {
  if (!insight || insight.insight_type !== 'review_theme') return null;
  const p = insight.structured_payload as {
    review_count?: unknown;
    average_rating?: unknown;
    themes?: unknown;
    improvement_suggestions?: unknown;
  } | null;
  if (typeof p?.review_count !== 'number') return null;
  const average = p.average_rating === null || p.average_rating === undefined ? NaN : Number(p.average_rating);
  const themes: ReviewSummary['themes'] = { positive: [], negative: [], neutral: [] };
  for (const x of Array.isArray(p.themes) ? (p.themes as { tag_key?: unknown; count?: unknown; sentiment?: unknown }[]) : []) {
    if (typeof x.tag_key !== 'string' || typeof x.count !== 'number') continue;
    if (x.sentiment === 'positive' || x.sentiment === 'negative' || x.sentiment === 'neutral')
      themes[x.sentiment].push({ label: tagLabel(x.tag_key), count: x.count });
  }
  for (const list of Object.values(themes)) list.sort((a, b) => b.count - a.count);
  return {
    reviews: p.review_count,
    average: Number.isFinite(average) ? average : null,
    themes,
    suggestions: (Array.isArray(p.improvement_suggestions) ? p.improvement_suggestions : []).filter(
      (s): s is string => typeof s === 'string' && !!s.trim(),
    ),
  };
}

// ---------------------------------------------------------------- invitations

export const INVITATION_TONE: Record<ReviewInvitation['status'], StatusTone> = {
  pending: 'neutral',
  sent: 'accent',
  opened: 'accent',
  reminded: 'accent',
  converted: 'success',
  expired: 'neutral',
  cancelled: 'neutral',
};

/** Still waiting for the customer: it can be cancelled (review_invitations.cancel). */
export const isWaiting = (s: ReviewInvitation['status']) => s === 'pending' || s === 'sent' || s === 'opened' || s === 'reminded';
