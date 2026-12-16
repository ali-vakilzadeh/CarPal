import type { AiInsight, Dispute, DisputeStatus } from '@carpal/api-contracts';
import { describe, expect, it } from 'vitest';
import { isWaiting, linkedReview, mayWithdraw, openDisputeOf, periodOf, reasonShort, summaryOf, tagLabel } from './follow-up-model';

const dispute = (o: Partial<Dispute> = {}) =>
  ({ id: 'd', target: { type: 'review', id: 'r' }, dispute_type: 'fake_review', status: 'open', ...o }) as Dispute;

describe('disputes', () => {
  it('counts a reason as the server does: trimmed, by code point', () => {
    expect(reasonShort('  123456789  ')).toBe(true);
    expect(reasonShort('1234567890')).toBe(false);
    expect(reasonShort('😀😀😀😀😀')).toBe(true);
  });

  it('never links to the review of a refused approval and never offers to withdraw that dispute', () => {
    expect(linkedReview(dispute())).toBe('r');
    expect(linkedReview(dispute({ target: { type: 'badge', id: 'b' } as Dispute['target'] }))).toBeNull();
    const objection = dispute({ dispute_type: 'review_approval_objection' });
    expect(linkedReview(objection)).toBeNull();
    expect(mayWithdraw(objection)).toBe(false);
  });

  it('offers withdrawing and finds the open dispute of a review only while CarPal has not decided', () => {
    const open: DisputeStatus[] = ['open', 'in_mediation'];
    for (const status of ['open', 'in_mediation', 'resolved_upheld', 'resolved_rejected', 'withdrawn'] as const) {
      expect(mayWithdraw(dispute({ status }))).toBe(open.includes(status));
      expect(openDisputeOf([dispute({ status })], 'r') !== null).toBe(open.includes(status));
    }
    expect(openDisputeOf([dispute()], 'other')).toBeNull();
    expect(openDisputeOf([dispute({ dispute_type: 'review_approval_objection' })], 'r')).toBeNull();
  });
});

describe('AI review summary', () => {
  const insight = (structured_payload: unknown, insight_type = 'review_theme') => ({ insight_type, structured_payload }) as AiInsight;

  it('asks for UTC days, today included, within the 366 days allowed', () => {
    const now = Date.parse('2026-12-16T23:30:00Z');
    expect(periodOf(30, now)).toEqual({ from: '2026-11-17', to: '2026-12-16' });
    expect(periodOf(365, now)).toEqual({ from: '2025-12-17', to: '2026-12-16' });
  });

  it('reads the summary, themes by sentiment and the most mentioned first', () => {
    expect(
      summaryOf(
        insight({
          review_count: 7,
          average_rating: '4.29',
          themes: [
            { tag_key: 'wait-time', count: 2, sentiment: 'negative' },
            { tag_key: 'price_clarity', count: 3, sentiment: 'negative' },
            { tag_key: 'honesty', count: 5, sentiment: 'positive' },
            { tag_key: 'odd', count: 'x', sentiment: 'positive' },
          ],
          improvement_suggestions: ['Say when the car is ready.', ' '],
        }),
      ),
    ).toEqual({
      reviews: 7,
      average: 4.29,
      themes: {
        positive: [{ label: 'honesty', count: 5 }],
        negative: [
          { label: 'price clarity', count: 3 },
          { label: 'wait time', count: 2 },
        ],
        neutral: [],
      },
      suggestions: ['Say when the car is ready.'],
    });
  });

  it('keeps a missing average missing and refuses other insights', () => {
    expect(summaryOf(insight({ review_count: 0, average_rating: null, themes: [], improvement_suggestions: [] }))).toMatchObject({
      reviews: 0,
      average: null,
    });
    expect(summaryOf(insight({ review_count: 1 }, 'review_response_draft'))).toBeNull();
    expect(summaryOf(insight(null))).toBeNull();
    expect(summaryOf(null)).toBeNull();
  });

  it('makes a tag readable', () => expect(tagLabel('on_time-delivery')).toBe('on time delivery'));
});

it('an invitation can be cancelled until the customer used it or it ended', () => {
  expect((['pending', 'sent', 'opened', 'reminded', 'converted', 'expired', 'cancelled'] as const).filter(isWaiting)).toEqual([
    'pending',
    'sent',
    'opened',
    'reminded',
  ]);
});
