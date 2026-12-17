// Pure rules of the Insights page (PP11; P-INS-01..04). Every number comes from the server: this file only sorts,
// groups and names them, and points at the page that can change one.
import type {
  Capability,
  CapabilityEvidence,
  ProviderBadge,
  ResponseTimeTarget,
  SkillHeatmapEntry,
  SuggestionPayload_organization,
} from '@carpal/api-contracts';
import type { SectionKey } from '@/features/shell';
import { ApiProblem } from '@/lib/api/problem';

/** Most rows a list operation gives in one page. */
export const LIMIT = 50;

export const INSIGHTS_TABS = ['overview', 'skills', 'plan', 'suggestions'] as const;
export type InsightsTab = (typeof INSIGHTS_TABS)[number];
export const insightsTab = (v: string | null): InsightsTab => INSIGHTS_TABS.find((k) => k === v) ?? 'overview';

/** A page of this app, with the query that opens the right part of it. */
export interface Target {
  section: SectionKey;
  query: string | null;
}
const to = (section: SectionKey, query: string | null = null): Target => ({ section, query });

// ---------------------------------------------------------------- overview

/**
 * Figures of P-INS-01 "Map & search visibility" that nothing counts yet (PRV-BR-21): insights_get answers 0 for the
 * first four in every period, and has no field for searches. They are shown as not counted, never as 0.
 */
export const NOT_COUNTED = ['profile_views', 'map_pin_views', 'directions_taps', 'requests_from_map', 'search_matches'] as const;

type Scope = SkillHeatmapEntry['scope_type'];
const SCOPES: readonly Scope[] = ['service_system', 'service_task', 'brand', 'model', 'series'];

/** The views of the heatmap that have at least one entry. */
export const scopesOf = (entries: readonly Pick<SkillHeatmapEntry, 'scope_type'>[]): Scope[] =>
  SCOPES.filter((s) => entries.some((e) => e.scope_type === s));

export type CellState = SkillHeatmapEntry['classification'] | 'insufficient';
/**
 * Docs/90 "Insufficient evidence": level 0 or 1 (the server's confidence 'low') says too little to call a skill weak.
 * 'emerging' and 'opportunity' are meant for such skills (Docs/54 §2.3) and stay as they are.
 */
export const cellState = (e: Pick<SkillHeatmapEntry, 'confidence' | 'classification'>): CellState =>
  e.confidence === 'low' && e.classification === 'weak' ? 'insufficient' : e.classification;

const codeOf = (err: unknown) => (err instanceof ApiProblem ? err.code : null);

export type HeatmapBlock = 'consent' | 'plan' | 'off' | 'failed';
export function heatmapBlock(err: unknown): HeatmapBlock {
  const code = codeOf(err);
  if (code === 'CONSENT_REQUIRED') return 'consent';
  if (code === 'ENTITLEMENT_REQUIRED') return 'plan';
  return code === 'FEATURE_DISABLED' ? 'off' : 'failed';
}

// ---------------------------------------------------------------- skills

/** The skills the business offers, the best proven first. Suggested ones wait in the Suggestions tab. */
export const skillsOf = (rows: readonly Capability[]): Capability[] =>
  rows.filter((c) => c.status === 'active').sort((a, b) => Number(b.confidence_score) - Number(a.confidence_score));

/**
 * The badge this skill earned or is waiting for: its scope names the skill's repair area or repair, and nothing outside
 * the skill. A badge for a whole make can come from other repair areas, so it is not this skill's.
 */
export function badgeFor(badges: readonly ProviderBadge[], c: Capability): ProviderBadge | null {
  const own = new Set([c.brand_node_id, c.model_node_id, c.series_node_id, c.service_system_node_id, c.service_task_node_id]);
  const held = badges.filter(
    ({ scope_taxonomy_node_ids: scope }) =>
      scope.some((id) => id === c.service_system_node_id || id === c.service_task_node_id) && scope.every((id) => own.has(id)),
  );
  return held.find((b) => b.status === 'active') ?? held.find((b) => b.status === 'pending_approval') ?? null;
}

/** The page with the record behind a piece of evidence; job logs and service records have no page in this app yet. */
export function evidenceTarget(ref: CapabilityEvidence['reference']): Target | null {
  const q = (key: string) => new URLSearchParams({ [key]: ref.id }).toString();
  switch (ref.type) {
    case 'appointment':
      return to('requests', q('r'));
    case 'review':
      return to('reviews', q('r'));
    case 'portfolio_item':
      return to('portfolio', q('i'));
    case 'certification':
      return to('profile', 'tab=certifications');
    default:
      return null;
  }
}

// ---------------------------------------------------------------- improvement plan

/**
 * Completeness gaps of provider.profile_get the business can act on, in the order of the dashboard's checklist.
 * Left out: location_verified is CarPal's own check (NX-02), and appointment_availability, which no setting closes: the
 * backend never sets the flag it reads (PRV-BR-22).
 */
const GAP_TARGETS = {
  hours_set: to('calendar', 'tab=hours'),
  service_categories: to('profile', 'tab=services'),
  business_info: to('profile', 'tab=business'),
  portfolio_items: to('portfolio'),
  certifications: to('profile', 'tab=certifications'),
  reviews_received: to('reviews', 't=invitations'),
  // Open until the business has answered requests for the first time (backend profile-rules.ts, facts.ts).
  response_rate: to('requests'),
} as const satisfies Record<string, Target>;
export type PlanGap = keyof typeof GAP_TARGETS;

export type PlanItem = { key: 'unanswered' | 'reply_time' | PlanGap; target: Target };

const TARGET_MINUTES: Record<ResponseTimeTarget, number> = { within_2h: 120, same_day: 1440, within_24h: 1440, within_48h: 2880 };

export function planItems(o: {
  gaps: readonly string[];
  responseMinutes: number | null;
  responseTarget: ResponseTimeTarget | null;
  unanswered: number;
  /** The gap reviews_received counts only today's reviews (PRV-BR-22), so it holds only for a shop without any. */
  hasReviews: boolean;
}): PlanItem[] {
  const slow = o.responseMinutes !== null && o.responseMinutes > TARGET_MINUTES[o.responseTarget ?? 'within_24h'];
  return [
    ...(o.unanswered > 0 ? [{ key: 'unanswered' as const, target: to('reviews') }] : []),
    ...(slow ? [{ key: 'reply_time' as const, target: to('requests') }] : []),
    ...(Object.keys(GAP_TARGETS) as PlanGap[])
      .filter((k) => o.gaps.includes(k) && !(k === 'reviews_received' && o.hasReviews))
      .map((key) => ({ key, target: GAP_TARGETS[key] })),
  ];
}

// ---------------------------------------------------------------- suggestions

export type ProfileGap = SuggestionPayload_organization['profile_gap'];
/** Where a suggested change is made; null for the logo and the cover, which this app cannot set yet. */
const SUGGESTION_TARGETS: Record<ProfileGap, Target | null> = {
  description: to('profile', 'tab=business'),
  opening_hours: to('calendar', 'tab=hours'),
  service_categories: to('profile', 'tab=services'),
  coverage: to('profile', 'tab=brands'),
  portfolio: to('portfolio'),
  logo: null,
  cover: null,
};
export const gapTarget = (gap: ProfileGap): Target | null => SUGGESTION_TARGETS[gap];

/** The profile gap a suggestion names, or null for a payload this page does not know. */
export function gapOf(payload: unknown): ProfileGap | null {
  const gap = (payload as { profile_gap?: unknown } | null)?.profile_gap;
  return typeof gap === 'string' && Object.hasOwn(SUGGESTION_TARGETS, gap) ? (gap as ProfileGap) : null;
}
