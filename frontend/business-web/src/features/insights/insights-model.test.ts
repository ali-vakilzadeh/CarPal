import type { Capability, CapabilityEvidence, ProviderBadge, SkillHeatmapEntry } from '@carpal/api-contracts';
import { describe, expect, it } from 'vitest';
import { ApiProblem, decideOutcome } from '@/lib/api/problem';
import {
  badgeFor,
  cellState,
  evidenceTarget,
  gapOf,
  gapTarget,
  heatmapBlock,
  insightsTab,
  planItems,
  scopesOf,
  skillsOf,
} from './insights-model';

const entry = (o: Partial<SkillHeatmapEntry>): SkillHeatmapEntry =>
  ({
    scope_type: 'service_system',
    node: { id: 'n', label: { text: 'Brakes', locale: 'en' } },
    score: '50.00',
    confidence: 'high',
    classification: 'strong',
    trend: null,
    ...o,
  }) as SkillHeatmapEntry;
const cap = (o: Partial<Capability>): Capability =>
  ({ id: 'c', service_system_node_id: 'sys', confidence_score: '0', status: 'active', ...o }) as Capability;
const badge = (o: Partial<ProviderBadge>): ProviderBadge =>
  ({ id: 'b', badge_type: 'system_expert', scope_taxonomy_node_ids: ['sys'], status: 'active', ...o }) as ProviderBadge;
const problem = (status: number, code: string) => new ApiProblem(status, { code } as never);

describe('insights model (PP11)', () => {
  it('names the gap of a suggestion only when it knows it', () => {
    expect(gapOf({ profile_gap: 'description' })).toBe('description');
    expect(gapOf({ profile_gap: 'toString' })).toBeNull();
    expect(gapOf(null)).toBeNull();
  });

  it('reads the tab from the address and falls back to the overview', () => {
    expect([null, 'skills', 'plan', 'suggestions', 'nope'].map(insightsTab)).toEqual([
      'overview',
      'skills',
      'plan',
      'suggestions',
      'overview',
    ]);
  });

  it('calls a weak skill with little evidence insufficient, and keeps the other classes', () => {
    expect(cellState(entry({ confidence: 'low', classification: 'weak' }))).toBe('insufficient');
    expect(cellState(entry({ confidence: 'moderate', classification: 'emerging' }))).toBe('emerging');
    expect(cellState(entry({}))).toBe('strong');
    // These two are given to skills with little evidence on purpose (Docs/54 §2.3): they stay visible.
    expect(cellState(entry({ confidence: 'low', classification: 'opportunity' }))).toBe('opportunity');
    expect(cellState(entry({ confidence: 'low', classification: 'emerging' }))).toBe('emerging');
  });

  it('offers only the views that have skills, repair areas first', () => {
    expect(scopesOf([entry({ scope_type: 'brand' }), entry({}), entry({ scope_type: 'brand' })])).toEqual(['service_system', 'brand']);
    expect(scopesOf([])).toEqual([]);
  });

  it('tells a missing consent and a switched-off heatmap from a failure', () => {
    expect(heatmapBlock(problem(403, 'CONSENT_REQUIRED'))).toBe('consent');
    expect(heatmapBlock(problem(404, 'FEATURE_DISABLED'))).toBe('off');
    expect(heatmapBlock(problem(403, 'ENTITLEMENT_REQUIRED'))).toBe('plan');
    expect(heatmapBlock(problem(500, 'INTERNAL'))).toBe('failed');
    expect(heatmapBlock(new Error('x'))).toBe('failed');
  });

  it('lists active skills only, the best proven first', () => {
    const rows = [
      cap({ id: 'a', confidence_score: '9.5' }),
      cap({ id: 'b', confidence_score: '110' }),
      cap({ id: 'p', status: 'pending_provider_approval', confidence_score: '300' }),
    ];
    expect(skillsOf(rows).map((c) => c.id)).toEqual(['b', 'a']);
  });

  it('finds the badge of a skill: every node of its scope belongs to the skill', () => {
    const c = cap({ brand_node_id: 'bmw' });
    expect(badgeFor([badge({})], c)?.id).toBe('b');
    expect(badgeFor([badge({ badge_type: 'make_specialist', scope_taxonomy_node_ids: ['bmw', 'sys'] })], c)?.id).toBe('b');
    expect(badgeFor([badge({ badge_type: 'make_specialist', scope_taxonomy_node_ids: ['bmw', 'other'] })], c)).toBeNull();
    // Earned by other repair areas of the same make: it says nothing about this one.
    expect(badgeFor([badge({ badge_type: 'make_specialist', scope_taxonomy_node_ids: ['bmw'] })], c)).toBeNull();
    // Not about one skill, or no longer held.
    expect(badgeFor([badge({ badge_type: 'highly_rated', scope_taxonomy_node_ids: [] })], c)).toBeNull();
    expect(badgeFor([badge({ status: 'revoked' })], c)).toBeNull();
  });

  it('opens the record behind a piece of evidence where this app has a page for it', () => {
    const ref = (type: CapabilityEvidence['reference']['type']) => evidenceTarget({ type, id: 'x y' });
    expect(ref('appointment')).toEqual({ section: 'requests', query: 'r=x+y' });
    expect(ref('review')).toEqual({ section: 'reviews', query: 'r=x+y' });
    expect(ref('portfolio_item')).toEqual({ section: 'portfolio', query: 'i=x+y' });
    expect(ref('certification')).toEqual({ section: 'profile', query: 'tab=certifications' });
    expect(ref('job_log')).toBeNull();
    expect(ref('service_record')).toBeNull();
  });

  it('builds the plan from server values only, each with the setting that does it', () => {
    const items = planItems({
      gaps: ['location_verified', 'response_rate', 'reviews_received', 'portfolio_items', 'hours_set', 'business_info'],
      responseMinutes: 200,
      responseTarget: 'within_2h',
      unanswered: 3,
      hasReviews: false,
    });
    expect(items.map((i) => [i.key, i.target.section, i.target.query])).toEqual([
      ['unanswered', 'reviews', null],
      ['reply_time', 'requests', null],
      ['hours_set', 'calendar', 'tab=hours'],
      ['business_info', 'profile', 'tab=business'],
      ['portfolio_items', 'portfolio', null],
      ['reviews_received', 'reviews', 't=invitations'],
      ['response_rate', 'requests', null],
    ]);
  });

  it('leaves out gaps the server reports wrongly: no reviews for a shop that has some, and appointment booking', () => {
    const gaps = ['reviews_received', 'appointment_availability'];
    const keys = (hasReviews: boolean) =>
      planItems({ gaps, responseMinutes: null, responseTarget: null, unanswered: 0, hasReviews }).map((i) => i.key);
    expect(keys(true)).toEqual([]);
    expect(keys(false)).toEqual(['reviews_received']);
  });

  it('asks for faster replies only past the time the shop promises (a day without a promise)', () => {
    const keys = (responseMinutes: number | null, responseTarget: 'within_48h' | null) =>
      planItems({ gaps: [], responseMinutes, responseTarget, unanswered: 0, hasReviews: true }).map((i) => i.key);
    expect(keys(1500, 'within_48h')).toEqual([]);
    expect(keys(1500, null)).toEqual(['reply_time']);
    expect(keys(1440, null)).toEqual([]);
    expect(keys(null, null)).toEqual([]);
  });

  it('sends a profile suggestion to its setting, and says when this app has none', () => {
    expect(gapTarget('description')).toEqual({ section: 'profile', query: 'tab=business' });
    expect(gapTarget('opening_hours')).toEqual({ section: 'calendar', query: 'tab=hours' });
    expect(gapTarget('service_categories')).toEqual({ section: 'profile', query: 'tab=services' });
    expect(gapTarget('coverage')).toEqual({ section: 'profile', query: 'tab=brands' });
    expect(gapTarget('portfolio')).toEqual({ section: 'portfolio', query: null });
    expect(gapTarget('logo')).toBeNull();
    expect(gapTarget('cover')).toBeNull();
  });

  it('tells a decision already made, a read-only plan and a failure apart', () => {
    expect(decideOutcome(problem(409, 'INVALID_TRANSITION'))).toBe('gone');
    expect(decideOutcome(problem(404, 'NOT_FOUND'))).toBe('gone');
    expect(decideOutcome(problem(403, 'ENTITLEMENT_REQUIRED'))).toBe('readOnly');
    expect(decideOutcome(problem(403, 'FORBIDDEN'))).toBe('readOnly');
    expect(decideOutcome(problem(503, 'UNAVAILABLE'))).toBe('failed');
    expect(decideOutcome(problem(403, 'CSRF_FAILED'))).toBe('failed');
  });
});
