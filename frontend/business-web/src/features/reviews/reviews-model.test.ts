// PP9 (copied from pwa/src/features/provider/replies-model.test.ts, PW5): review rules — tabs and filters, the reply state of a review, how a reply is saved so the backend's AI marks
// stay true, the AI risk note, and the approval's days left, answer body and lookup (PRV-BR-15 fallback).
import type { AiInsight, OrgReview, ReviewApprovalView, ReviewResponse } from '@carpal/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  approvalBody,
  approvalVehicle,
  approvalWork,
  boxOf,
  daysLeft,
  daysSince,
  draftOf,
  excerpt,
  findApproval,
  isReplyTab,
  isReviewFilter,
  isTouched,
  keepMine,
  needsReplyFirst,
  offerAiDraft,
  reconcileBox,
  replyState,
  replyText,
  reviewVehicle,
  reviewsQuery,
  starsOf,
  riskFlags,
  saveStep,
  savedReply,
  textLocale,
  workOf,
} from './reviews-model';

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-30T10:00:00Z');

const response = (o: Partial<ReviewResponse> = {}): ReviewResponse =>
  ({
    id: 'resp1',
    version: 2,
    response_text: 'Thank you, Sara.',
    content_locale: 'en',
    ai_draft_insight_id: 'ins1',
    ai_assisted: true,
    edited_after_ai: false,
    sensitivity_flags: [],
    status: 'draft',
    ...o,
  }) as ReviewResponse;

const review = (o: Partial<OrgReview> = {}) =>
  ({ id: 'r', status: 'published', response: null, response_draft: null, ...o }) as Pick<
    OrgReview,
    'status' | 'response' | 'response_draft'
  > & {
    id: string;
  };

describe('inbox', () => {
  it('knows its tabs and filters', () => {
    expect(isReplyTab('approvals')).toBe(true);
    expect(isReplyTab('comments')).toBe(false);
    expect(isReplyTab(null)).toBe(false);
    expect(isReviewFilter('all')).toBe(true);
    expect(isReviewFilter('negative')).toBe(false);
  });

  it('asks "Needs a reply" with the same arguments as Today\'s counter', () => {
    expect(reviewsQuery('needs_reply')).toEqual({ status: 'published', has_response: false, limit: 50 });
    expect(reviewsQuery('all')).toEqual({ limit: 50 });
    expect(reviewsQuery('all', 2)).toEqual({ limit: 50, rating: 2 });
    expect(reviewsQuery('needs_reply', 1)).toEqual({ status: 'published', has_response: false, limit: 50, rating: 1 });
  });

  it('reads a star rating from the address, else none', () => {
    expect(starsOf('5')).toBe(5);
    expect(starsOf('1')).toBe(1);
    expect(starsOf('0')).toBeNull();
    expect(starsOf('2.5')).toBeNull();
    expect(starsOf(null)).toBeNull();
  });

  it('tells removed, draft, replied and unanswered reviews apart', () => {
    const pub = { response_text: 'Thanks', content_locale: 'en' as const, published_at: '2026-11-01T00:00:00Z' };
    expect(replyState(review({ status: 'removed', response: pub }))).toBe('removed');
    expect(replyState(review({ response: pub, response_draft: response() }))).toBe('draft');
    expect(replyState(review({ response: pub }))).toBe('replied');
    expect(replyState(review())).toBe('none');
  });

  it('lists reviews that need a reply first and keeps the server order inside each group', () => {
    const pub = { response_text: 'x', content_locale: 'en' as const, published_at: '' };
    const items = [
      review({ id: 'a', response: pub }),
      review({ id: 'b' }),
      review({ id: 'c', status: 'removed' }),
      review({ id: 'd', response_draft: response() }),
      review({ id: 'e' }),
    ];
    expect(needsReplyFirst(items).map((r) => r.id)).toEqual(['b', 'e', 'd', 'a', 'c']);
  });

  it('counts whole days, cuts long excerpts and names the work and the car', () => {
    expect(daysSince(new Date(NOW - 2.5 * DAY).toISOString(), NOW)).toBe(2);
    expect(daysSince(new Date(NOW + DAY).toISOString(), NOW)).toBe(0);
    expect(excerpt('short')).toBe('short');
    expect(excerpt('x'.repeat(300))).toHaveLength(221);
    expect(workOf({ service_system: { text: 'Suspension' }, service_task: null })).toBe('Suspension');
    expect(workOf({ service_system: { text: 'Suspension' }, service_task: { text: 'Control arm' } })).toBe('Control arm');
    expect(
      reviewVehicle({
        brand: { text: 'BMW', locale: 'en' },
        model: { text: '3 Series', locale: 'en' },
        series: { text: 'E90', locale: 'en' },
      }),
    ).toBe('BMW 3 Series (E90)');
    expect(reviewVehicle(null)).toBeNull();
  });
});

describe('saving a reply (ai_assisted and edited_after_ai stay true)', () => {
  const saved = savedReply(response())!;

  it('reads the saved draft', () => {
    expect(saved).toEqual({ id: 'resp1', version: 2, text: 'Thank you, Sara.', insightId: 'ins1' });
    expect(savedReply(null)).toBeNull();
  });

  it('creates when nothing is saved', () => {
    expect(saveStep(null, { text: 'Hi', insightId: null })).toBe('create');
    expect(saveStep(null, { text: 'Hi', insightId: 'ins9' })).toBe('create');
  });

  it('publishes an untouched AI draft without an update (an update always marks it edited)', () => {
    expect(saveStep(saved, { text: 'Thank you, Sara.', insightId: 'ins1' })).toBe('none');
  });

  it('updates only when the text changed', () => {
    expect(saveStep(saved, { text: 'Thank you, Sara!', insightId: 'ins1' })).toBe('update');
  });

  it('recreates when the box holds another AI draft than the saved one', () => {
    expect(saveStep(saved, { text: 'Dear Sara', insightId: 'ins2' })).toBe('recreate');
    expect(saveStep(savedReply(response({ ai_draft_insight_id: undefined }))!, { text: 'Dear Sara', insightId: 'ins2' })).toBe('recreate');
  });

  it('sends the text as typed and refuses a blank one', () => {
    expect(replyText('  ')).toBeNull();
    expect(replyText('Thanks \n')).toBe('Thanks \n');
  });

  it('takes the language from the letters', () => {
    expect(textLocale('ممنون از اعتماد شما', 'en')).toBe('fa');
    expect(textLocale('Thank you', 'fa')).toBe('en');
    expect(textLocale('۱۲۳ 🙂', 'en')).toBe('fa');
    expect(textLocale('123', 'fa')).toBe('fa');
  });

  it('reads the AI draft and its tone from a review_response_draft insight only', () => {
    const insight = (o: Partial<AiInsight>) =>
      ({
        id: 'i',
        insight_type: 'review_response_draft',
        structured_payload: { draft_text: 'Thanks Sara ', tone: 'friendly' },
        ...o,
      }) as AiInsight;
    expect(draftOf(insight({}))).toEqual({ text: 'Thanks Sara ', tone: 'friendly' });
    expect(draftOf(insight({ structured_payload: { draft_text: 'x', tone: 'loud' } as never }))).toEqual({ text: 'x', tone: null });
    expect(draftOf(insight({ structured_payload: { draft_text: '  ', tone: 'brief' } as never }))).toBeNull();
    expect(draftOf(insight({ insight_type: 'triage_summary' }))).toBeNull();
    expect(draftOf(null)).toBeNull();
  });
});

describe('the reply box and a colleague', () => {
  const mine = { ...boxOf(response()), text: 'My words' };
  const theirs = response({ version: response().version + 1, response_text: 'Their words' });

  it('counts text the server stores the same as saved (trimmed, NFC)', () => {
    expect(isTouched({ ...boxOf(response({ response_text: 'Caf\u00e9' })), text: ' Cafe\u0301\n' })).toBe(false);
    expect(saveStep(savedReply(response()), { text: 'Thank you, Sara.\n', insightId: 'ins1' })).toBe('none');
    expect(isTouched(mine)).toBe(true);
  });

  it('follows the server while untouched and never when touched', () => {
    expect(reconcileBox(boxOf(response()), theirs)).toEqual(boxOf(theirs));
    expect(reconcileBox(boxOf(response()), null)).toEqual(boxOf(null));
    expect(reconcileBox(mine, theirs)).toEqual({ ...mine, theirs });
    expect(reconcileBox(mine, null)).toEqual({ ...mine, base: null });
  });

  it('ignores an older answer, and drops a choice that is gone', () => {
    const saved = { ...boxOf(theirs), text: 'My words' };
    expect(reconcileBox(saved, response())).toBe(saved);
    expect(reconcileBox({ ...mine, base: null, theirs }, null)).toEqual({ ...mine, base: null });
  });

  it('keeps my text against the draft the person has seen', () => {
    expect(keepMine({ ...mine, theirs })).toEqual({ ...mine, base: theirs });
  });

  it('offers an AI draft beside own words and puts it over an untouched earlier AI draft', () => {
    const p = { insight: { id: 'ins2' } as AiInsight, text: 'AI words', tone: null };
    expect(offerAiDraft(mine, p)).toEqual({ ...mine, pending: p });
    const filled = offerAiDraft(boxOf(null), p);
    expect(filled).toMatchObject({ text: 'AI words', insightId: 'ins2', pending: null });
    expect(offerAiDraft(filled, { ...p, text: 'Other AI words' }).text).toBe('Other AI words');
  });
});

describe('AI risk note', () => {
  it('says nothing without an AI draft and without saved flags', () => {
    expect(riskFlags(null, null)).toBeNull();
    expect(riskFlags(null, response())).toBeNull();
  });

  it('says "nothing detected" only for a checked AI draft', () => {
    expect(riskFlags({ safety_flags: [] }, null)).toEqual([]);
  });

  it('joins the AI flags and the saved reply flags in one order', () => {
    expect(riskFlags({ safety_flags: ['privacy_sensitive', 'legal_sensitive'] }, null)).toEqual(['legal', 'privacy']);
    expect(riskFlags({ safety_flags: ['safety_critical'] }, response({ sensitivity_flags: ['legal'] }))).toEqual(['legal', 'safety']);
    expect(riskFlags(null, response({ sensitivity_flags: ['privacy'] }))).toEqual(['privacy']);
  });
});

describe('approval request', () => {
  const view = (id: string, o: Partial<ReviewApprovalView['visit_context']> = {}): ReviewApprovalView => ({
    review_id: id,
    submitted_at: '2026-11-18T09:00:00Z',
    due_at: '2026-11-25T09:00:00Z',
    author_display_name: 'Hossein A.',
    visit_context: {
      service_system: { text: 'Suspension', locale: 'en' },
      service_task: null,
      service_date: null,
      vehicle: null,
      location_id: null,
      ...o,
    },
  });

  it('counts the days left, 0 on the last day', () => {
    expect(daysLeft(new Date(NOW + 4.2 * DAY).toISOString(), NOW)).toBe(5);
    expect(daysLeft(new Date(NOW + 3_600_000).toISOString(), NOW)).toBe(1);
    expect(daysLeft(new Date(NOW - 1).toISOString(), NOW)).toBe(0);
  });

  it('sends the contract values and the note only when it says something', () => {
    expect(approvalBody('confirmed', '   ')).toEqual({ answer: 'confirmed' });
    expect(approvalBody('rejected', ' Never had a car of this brand. ')).toEqual({
      answer: 'rejected',
      note: 'Never had a car of this brand.',
    });
    expect(approvalBody('rejected', 'x'.repeat(600)).note).toHaveLength(500);
  });

  it('names the kind of work and the car only', () => {
    expect(approvalWork(view('a').visit_context)).toBe('Suspension');
    expect(approvalWork(view('a', { service_task: { text: 'Control arm', locale: 'en' } }).visit_context)).toBe('Suspension · Control arm');
    expect(approvalWork(view('a', { service_system: null }).visit_context)).toBeNull();
    expect(
      approvalVehicle(
        view('a', { vehicle: { brand: { text: 'BMW', locale: 'en' }, model: { text: '3 Series', locale: 'en' } } }).visit_context,
      ),
    ).toBe('BMW 3 Series');
  });

  it('finds an approval through the pages and stops at the end', async () => {
    const pages: Record<string, { items: ReviewApprovalView[]; next_cursor: string | null }> = {
      first: { items: [view('a')], next_cursor: 'c2' },
      c2: { items: [view('b'), view('target')], next_cursor: null },
    };
    const page = vi.fn(async (cursor: string | undefined) => pages[cursor ?? 'first']!);
    expect((await findApproval(page, 'target'))?.review_id).toBe('target');
    expect(page.mock.calls.map((c) => c[0])).toEqual([undefined, 'c2']);
    expect(await findApproval(page, 'answered')).toBeNull();
  });

  it('gives up after ten pages', async () => {
    const page = vi.fn(async () => ({ items: [view('x')], next_cursor: 'more' }));
    expect(await findApproval(page, 'never')).toBeNull();
    expect(page).toHaveBeenCalledTimes(10);
  });
});
