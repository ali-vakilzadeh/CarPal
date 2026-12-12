import { describe, expect, it } from 'vitest';
import { ApiProblem } from '@/lib/api/problem';
import {
  captionStep,
  coverOf,
  defaultTitle,
  jobDateOf,
  pairPhotos,
  publishOutcome,
  redactionGate,
  showcaseOrder,
  showcaseState,
  tagIdsFrom,
} from './photos-model';

const media = (id: string, role: 'before' | 'after' | 'cover') => ({
  attachment_id: `att-${id}-${role}`,
  media_asset_id: id,
  media_type: 'image' as const,
  role,
  pair_group_key: role === 'cover' ? null : 'pair-1',
  display_order: 0,
  caption: null,
  url: `https://cdn/${id}`,
  thumbnail_url: null,
  width: null,
  height: null,
});

describe('photos model (PW7)', () => {
  it('maps a portfolio item to the status the Workshop shows', () => {
    expect(showcaseState({ status: 'draft', customer_consent_status: 'not_required' })).toBe('draft');
    expect(showcaseState({ status: 'draft', customer_consent_status: 'requested' })).toBe('waiting_for_customer');
    expect(showcaseState({ status: 'draft', customer_consent_status: 'withdrawn' })).toBe('declined');
    expect(showcaseState({ status: 'pending_review', customer_consent_status: 'requested' })).toBe('being_reviewed');
    expect(showcaseState({ status: 'published', customer_consent_status: 'granted' })).toBe('live');
    expect(showcaseState({ status: 'rejected', customer_consent_status: 'granted' })).toBe('declined');
  });

  it('lists drafts first and leaves archived showcases out', () => {
    const at = (d: string) => `2026-12-0${d}T10:00:00Z`;
    const list = showcaseOrder([
      { id: 'live', status: 'published', customer_consent_status: 'granted', updated_at: at('5') },
      { id: 'old', status: 'archived', customer_consent_status: 'granted', updated_at: at('6') },
      { id: 'd1', status: 'draft', customer_consent_status: 'not_required', updated_at: at('1') },
      { id: 'd2', status: 'draft', customer_consent_status: 'not_required', updated_at: at('3') },
    ] as const);
    expect(list.map((p) => p.id)).toEqual(['d2', 'd1', 'live']);
  });

  it('pairs the n-th Before with the n-th After and gives lone photos their own key', () => {
    expect(pairPhotos(['b1', 'b2'], ['a1'])).toEqual([
      { media_asset_id: 'b1', role: 'before', pair_group_key: 'pair-1', display_order: 0 },
      { media_asset_id: 'a1', role: 'after', pair_group_key: 'pair-1', display_order: 1 },
      { media_asset_id: 'b2', role: 'before', pair_group_key: 'pair-2', display_order: 2 },
    ]);
  });

  it('builds a title from the work and the car within 140 characters', () => {
    expect(defaultTitle('Brake pads', 'Peugeot 206', 'Showcase')).toBe('Brake pads · Peugeot 206');
    expect(defaultTitle(null, '', 'Showcase')).toBe('Showcase');
    expect(defaultTitle('x'.repeat(200), null, 'S').length).toBe(140);
  });

  it('never dates a job in the future', () => {
    const now = Date.parse('2026-12-11T12:00:00Z');
    expect(jobDateOf('2026-12-09T08:00:00Z', now)).toBe('2026-12-09');
    expect(jobDateOf('2027-01-01T08:00:00Z', now)).toBe('2026-12-11');
    expect(jobDateOf(null, now)).toBe('2026-12-11');
  });

  it('takes the cover attachment, else the first After', () => {
    expect(coverOf({ media: [media('b', 'before'), media('a', 'after')] })).toBe('a');
    expect(coverOf({ media: [media('b', 'before'), media('a', 'after'), media('b', 'cover')] })).toBe('b');
    expect(coverOf({ media: [] })).toBeNull();
  });

  it('holds the customer request until every flagged photo is decided and processed', () => {
    expect(redactionGate([{ redaction_status: 'not_needed' }, { redaction_status: 'completed' }])).toBe('ok');
    expect(redactionGate([{ redaction_status: 'suggested' }, { redaction_status: 'completed' }])).toBe('undecided');
    expect(redactionGate([{ redaction_status: 'pending' }])).toBe('pending');
    expect(redactionGate([{ redaction_status: 'failed' }, { redaction_status: 'suggested' }])).toBe('failed');
    expect(redactionGate([])).toBe('ok');
  });

  it('saves an AI-drawn caption as ai_approved with its insight once, and the person’s own words as manual', () => {
    const none = { caption: undefined, caption_source: undefined, ai_caption_insight_id: undefined };
    expect(captionStep('  Fresh pads  ', 'ins-1', none)).toEqual({
      caption: 'Fresh pads',
      caption_source: 'ai_approved',
      ai_caption_insight_id: 'ins-1',
    });
    expect(captionStep('Fresh pads', null, none)).toEqual({ caption: 'Fresh pads', caption_source: 'manual' });
    const saved = { caption: 'Fresh pads', caption_source: 'ai_approved' as const, ai_caption_insight_id: 'ins-1' };
    expect(captionStep('Fresh pads', 'ins-1', saved)).toBeNull();
    expect(captionStep('Fresh pads, quiet stops', 'ins-1', saved)).toEqual({
      caption: 'Fresh pads, quiet stops',
      caption_source: 'ai_approved',
    });
    expect(captionStep('   ', null, none)).toBeNull();
  });

  it('turns AI tag words into known taxonomy nodes', () => {
    const nodes = [
      { id: 'n-brakes', name: { text: 'Brakes' } },
      { id: 'n-pads', name: { text: 'Brake  pads' } },
    ];
    expect(tagIdsFrom(['brakes', 'brake pads', 'shiny', 'Brakes'], nodes)).toEqual(['n-brakes', 'n-pads']);
  });

  it('maps a refused publish (the server sends no detail, so every consent refusal is alike)', () => {
    const consent = new ApiProblem(403, { code: 'CONSENT_REQUIRED', consent_type: 'showcase_publishing' });
    expect(publishOutcome(consent)).toEqual({ kind: 'consent' });
    expect(publishOutcome(new ApiProblem(422, { code: 'PUBLISH_REQUIREMENTS_UNMET', requirements: ['media'] }))).toEqual({
      kind: 'noPhotos',
    });
    expect(publishOutcome(new ApiProblem(409, { code: 'MEDIA_NOT_READY' }))).toEqual({ kind: 'photosNotReady' });
    expect(publishOutcome(new ApiProblem(409, { code: 'INVALID_TRANSITION' }))).toEqual({ kind: 'changed' });
    expect(publishOutcome(new ApiProblem(403, { code: 'FORBIDDEN' }))).toEqual({ kind: 'forbidden' });
    expect(publishOutcome(new ApiProblem(0, {}))).toEqual({ kind: 'offline' });
  });
});
