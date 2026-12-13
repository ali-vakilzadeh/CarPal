import { describe, expect, it } from 'vitest';
import { ApiProblem } from '@/lib/api/problem';
import {
  attachmentChanges,
  attachmentPlan,
  keepArranged,
  captionStep,
  columnsOf,
  coverOf,
  defaultTitle,
  itemActions,
  jobDateOf,
  jobsReadyForPhotos,
  moveBefore,
  movePhoto,
  pairPhotos,
  publicShowcaseUrl,
  publishOutcome,
  redactionGate,
  showcaseOrder,
  showcaseState,
  tagIdsFrom,
} from './model';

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

describe('portfolio model (copied from the PWA, PW7)', () => {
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

describe('portfolio board and list (PP8)', () => {
  const photo = (id: string, role: 'before' | 'after', pair: string, order: number) => ({
    attachment_id: id,
    role,
    pair_group_key: pair,
    display_order: order,
  });
  const saved = [photo('b1', 'before', 'pair-1', 0), photo('a1', 'after', 'pair-1', 1), photo('b2', 'before', 'pair-2', 2), photo('a2', 'after', 'pair-2', 3)];

  it('reads the columns in order', () => {
    expect(columnsOf(saved)).toEqual({ before: ['b1', 'b2'], after: ['a1', 'a2'] });
  });

  it('moves a photo within its column and to the other one, clamping the place', () => {
    const cols = columnsOf(saved);
    expect(movePhoto(cols, 'b2', 'before', 0)).toEqual({ before: ['b2', 'b1'], after: ['a1', 'a2'] });
    expect(movePhoto(cols, 'b1', 'after', 99)).toEqual({ before: ['b2'], after: ['a1', 'a2', 'b1'] });
    expect(movePhoto(cols, 'a1', 'after', -3)).toEqual(cols);
    expect(cols).toEqual({ before: ['b1', 'b2'], after: ['a1', 'a2'] });
  });

  it('drops a photo before another one or at the end', () => {
    const cols = columnsOf(saved);
    expect(moveBefore(cols, 'a2', 'before', 'b2')).toEqual({ before: ['b1', 'a2', 'b2'], after: ['a1'] });
    expect(moveBefore(cols, 'b1', 'before', null)).toEqual({ before: ['b2', 'b1'], after: ['a1', 'a2'] });
    expect(moveBefore(cols, 'b1', 'before', 'b1')).toEqual(cols);
  });

  it('sends only the attachments whose pair or place changed', () => {
    expect(attachmentChanges(saved, columnsOf(saved))).toEqual([]);
    expect(attachmentChanges(saved, { before: ['b2', 'b1'], after: ['a1', 'a2'] })).toEqual([
      { attachment_id: 'b2', role: 'before', pair_group_key: 'pair-1', display_order: 0 },
      { attachment_id: 'b1', role: 'before', pair_group_key: 'pair-2', display_order: 2 },
    ]);
    // A photo moved to After: the Before column is shorter, the last After keeps its own pair.
    expect(attachmentChanges(saved, { before: ['b1'], after: ['a1', 'b2', 'a2'] })).toEqual([
      { attachment_id: 'b2', role: 'after', pair_group_key: 'pair-2', display_order: 2 },
      { attachment_id: 'a2', role: 'after', pair_group_key: 'pair-3', display_order: 3 },
    ]);
  });

  it('saves any arrangement one call at a time without two photos sharing a pair and role', () => {
    // media_attachments_pair_uq: (pair key, role) is unique among the live photos; each call is its own transaction.
    const apply = (cols: { before: string[]; after: string[] }) => {
      const rows = new Map(saved.map((m) => [m.attachment_id, { ...m }]));
      for (const { attachment_id, ...body } of attachmentPlan(saved, cols)) {
        const row = { ...rows.get(attachment_id)!, ...body };
        const clash = [...rows.values()].some(
          (r) => r.attachment_id !== attachment_id && r.role === row.role && r.pair_group_key === row.pair_group_key,
        );
        if (clash) throw new Error(`${attachment_id} takes ${row.role}/${row.pair_group_key}`);
        rows.set(attachment_id, row);
      }
      return pairPhotos(cols.before, cols.after).every((p) => {
        const r = rows.get(p.media_asset_id)!;
        return r.role === p.role && r.pair_group_key === p.pair_group_key && r.display_order === p.display_order;
      });
    };
    expect(apply({ before: ['b2', 'b1'], after: ['a1', 'a2'] })).toBe(true); // a swap
    expect(apply({ before: ['b2'], after: ['b1', 'a1', 'a2'] })).toBe(true); // the first Before to After, first place
    expect(apply({ before: ['b1'], after: ['a1', 'b2', 'a2'] })).toBe(true);
    expect(apply({ before: ['a2', 'b1', 'b2'], after: ['a1'] })).toBe(true);
    // Nothing changed, nothing sent; one changed photo needs no parking.
    expect(attachmentPlan(saved, { before: ['b1', 'b2'], after: ['a1', 'a2'] })).toEqual([]);
    expect(attachmentPlan(saved, { before: ['b1', 'b2', 'a2'], after: ['a1'] })).toEqual([
      { attachment_id: 'a2', role: 'before', pair_group_key: 'pair-3', display_order: 3 },
    ]);
  });

  it('finishes a save stopped half way from the rows as they were left', () => {
    const target = { before: ['a2', 'b1'], after: ['b2', 'a1'] };
    const plan = attachmentPlan(saved, target);
    type R = (typeof saved)[number];
    const run = (rows: Map<string, R>, calls: typeof plan) => {
      for (const { attachment_id, ...body } of calls) {
        const row = { ...rows.get(attachment_id)!, ...body };
        const clash = [...rows.values()].some((r) => r.attachment_id !== attachment_id && r.role === row.role && r.pair_group_key === row.pair_group_key);
        if (clash) throw new Error(`${attachment_id} takes ${row.role}/${row.pair_group_key}`);
        rows.set(attachment_id, row);
      }
    };
    for (let k = 0; k <= plan.length; k++) {
      const rows = new Map(saved.map((m) => [m.attachment_id, { ...m }]));
      run(rows, plan.slice(0, k));
      // The page reads the rows again and the person saves the same arrangement.
      const now = [...rows.values()].sort((a, b) => a.display_order - b.display_order);
      // Once every photo is parked, the order is already the final one; only keys are left.
      if (k >= plan.length / 2) expect(columnsOf(now)).toEqual(target);
      run(rows, attachmentPlan(now, target));
      expect(attachmentChanges([...rows.values()], target)).toEqual([]);
    }
  });

  it('keeps the arrangement over photos added or removed elsewhere', () => {
    const now = [...saved.filter((m) => m.attachment_id !== 'a1'), photo('b3', 'before', 'pair-3', 4)];
    expect(keepArranged({ before: ['b2', 'b1'], after: ['a1', 'a2'] }, now)).toEqual({ before: ['b2', 'b1', 'b3'], after: ['a2'] });
  });

  it('lists the closed visits without a showcase, ignoring archived ones', () => {
    const jobs = [
      { id: 'j1', status: 'completed' as const },
      { id: 'j2', status: 'completed' as const },
      { id: 'j3', status: 'completed' as const },
    ];
    const items = [
      { appointment_id: 'j1', status: 'draft' as const },
      { appointment_id: 'j2', status: 'archived' as const },
    ];
    expect(jobsReadyForPhotos(jobs, items).map((j) => j.id)).toEqual(['j2', 'j3']);
  });

  it('builds the public page link and the actions of a showcase', () => {
    expect(publicShowcaseUrl('https://pwa.example', 'fa', 'p1')).toBe('https://pwa.example/fa/post/p1');
    expect(itemActions({ status: 'published', customer_consent_status: 'granted' })).toEqual({ archive: true, view: true });
    expect(itemActions({ status: 'draft', customer_consent_status: 'not_required' })).toEqual({ archive: true, view: false });
    expect(itemActions({ status: 'archived', customer_consent_status: 'granted' })).toEqual({ archive: false, view: false });
  });
});
