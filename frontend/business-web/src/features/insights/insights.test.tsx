/**
 * Insights (PP11; P-INS-01..04) on desktop. The heatmap shows the server's scores by the chosen view and says why it
 * has none (consent, plan, off); figures nothing counts are called "Not counted yet", never 0. A skill opens with its
 * level, badge and evidence, and evidence the AI linked is confirmed or rejected there. The plan lists steps from the
 * shop's own figures, each a link to the page that does it. AI suggestions are labelled, accepted (which changes
 * nothing in the profile), rejected or edited in their setting; a late or refused decision says so.
 */
import type { AiSuggestion, Capability, CapabilityEvidence, OperationId, ProviderBadge, SkillHeatmapEntry } from '@carpal/api-contracts';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StaticProviderContext } from '@/features/shell';
import { FIXTURE_BUSINESSES, fixtureBusinesses, fixtureContext } from '@/features/shell/fixtures';
import type { ApiClient } from '@/lib/api/client';
import { EtagCache } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';
import { ApiProvider } from '@/lib/api/query';
import { OperationGate } from '@/lib/api/retry';
import { FormatProvider } from '@/lib/format/client';
import { I18nProvider } from '@/lib/i18n/client';
import { BUNDLED, NAMESPACES, pickNamespaces } from '@/lib/i18n/dictionary';
import { InsightsPage } from './insights';

const nav = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/en/provider/insights',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));

const T = BUNDLED.en.web.insights;
const SUG = BUNDLED.en.web.onboarding.suggestions;
const FINISH = BUNDLED.en.provider.today.finish;
const ORG = FIXTURE_BUSINESSES[0]!.orgId;

type Args = { path?: Record<string, string>; query?: Record<string, unknown>; body?: unknown };
type Handlers = Partial<Record<OperationId, (args: Args) => unknown>>;
const page = <T,>(items: T[], next_cursor: string | null = null) => ({ items, next_cursor });
const refuse = (status: number, code: string) => () => {
  throw new ApiProblem(status, { code });
};

const label = (text: string) => ({ text, locale: 'en' as const });
const entry = (id: string, name: string, o: Partial<SkillHeatmapEntry> = {}): SkillHeatmapEntry => ({
  scope_type: 'service_system',
  node: { id, label: label(name) },
  score: '55.00',
  confidence: 'high',
  classification: 'strong',
  trend: null,
  rating_trend: null,
  repeat_customer_count: null,
  local_demand_score: null,
  evidence_summary: 'Level 3 from verified evidence.',
  insight_id: 'i',
  generated_at: '2026-12-16T01:00:00Z',
  ...o,
});
const cap = (o: Partial<Capability> = {}): Capability =>
  ({
    id: 'c1',
    version: 1,
    service_system_node_id: 'susp',
    experience_level: 'expert',
    public_visibility: true,
    confidence_level: 'strong_evidence',
    confidence_score: '110',
    evidence_count: 12,
    badge_eligible: true,
    source: 'provider_declared',
    status: 'active',
    ...o,
  }) as Capability;
const proof = (id: string, o: Partial<CapabilityEvidence> = {}): CapabilityEvidence =>
  ({
    id,
    version: 1,
    capability_id: 'c1',
    evidence_type: 'completed_appointment',
    reference: { type: 'appointment', id: 'ap1' },
    base_weight: 10,
    evidence_date: '2026-11-20',
    linked_by: 'system_rule',
    ai_insight_id: null,
    status: 'active',
    ...o,
  }) as CapabilityEvidence;
const suggestion = (id: string, gap: string, o: Partial<AiSuggestion> = {}): AiSuggestion =>
  ({
    id,
    insight_id: 'i',
    target: { type: 'organization', id: ORG },
    suggestion_text: `Text of ${id}`,
    suggested_action: 'review',
    proposed_payload: { profile_gap: gap },
    status: 'pending',
    decided_at: null,
    ...o,
  }) as AiSuggestion;

const NODES: Record<string, { id: string; name: string }[]> = {
  service_system: [
    { id: 'susp', name: 'Suspension' },
    { id: 'brk', name: 'Brakes' },
  ],
  vehicle_brand: [{ id: 'bmw', name: 'BMW' }],
  vehicle_model: [{ id: 'm3', name: '3 Series' }],
};
const FIGURES = {
  period: { from: '2026-09-19', to: '2026-12-17' },
  profile_completeness: 80,
  measured_response_time_minutes: 95,
  overall_rating: '4.70',
  review_count: 31,
  category_ratings: [{ node_id: 'susp', rating: '4.80', count: 9 }],
  profile_views: 0,
  map_pin_views: 0,
  directions_taps: 0,
  requests_received: 42,
  requests_from_map: 0,
  completion_rate: '0.9200',
};
const PROFILE = { completeness_gaps: [] as string[], measured_response_time_minutes: 95, response_time_target: null };

function renderPage(handlers: Handlers = {}) {
  const calls: { opId: string; args: Args }[] = [];
  const all: Handlers = {
    'ai.skill_heatmap': () => ({ entries: [entry('susp', 'Suspension')], generated_at: '2026-12-16T01:00:00Z' }),
    'provider.insights_get': () => FIGURES,
    'provider.profile_get': () => PROFILE,
    'provider.capabilities_list': () => page([cap()]),
    'provider.coverage_list': () => page([]),
    'provider.capability_evidence_list': () => page([proof('e1')]),
    'badges.list': () => page([]),
    'reviews.org_list': () => page([]),
    'ai.suggestions_list': () => page([]),
    'taxonomy.snapshot': ({ query }) =>
      page((NODES[String(query?.type)] ?? []).map((n, i) => ({ id: n.id, name: label(n.name), sort_order: i, status: 'active' }))),
    ...handlers,
  };
  const api = vi.fn(async (opId: string, args: Args = {}) => {
    calls.push({ opId, args });
    const h = all[opId as OperationId];
    if (!h) throw new ApiProblem(501, { code: 'NOT_IMPLEMENTED' });
    return h(args);
  });
  const client = {
    api,
    call: vi.fn(async (opId: string, args: Args) => ({ data: await api(opId, args), status: 200, etag: null })),
    etags: new EtagCache(),
    gate: new OperationGate(),
  } as unknown as ApiClient;
  render(
    <I18nProvider locale="en" resources={pickNamespaces(BUNDLED.en, NAMESPACES)}>
      <FormatProvider timeZone="UTC" distanceUnit="km">
        <ApiProvider client={client}>
          <StaticProviderContext value={fixtureContext(fixtureBusinesses('provider_owner'))}>
            <InsightsPage />
          </StaticProviderContext>
        </ApiProvider>
      </FormatProvider>
    </I18nProvider>,
  );
  return calls;
}
const of = (calls: { opId: string; args: Args }[], op: OperationId) => calls.filter((c) => c.opId === op);

beforeEach(() => {
  nav.search = '';
});

describe('Insights: overview (P-INS-01)', () => {
  it('shows the server scores by the chosen view, with the reason for each class', async () => {
    renderPage({
      'ai.skill_heatmap': () => ({
        entries: [
          entry('susp', 'Suspension'),
          entry('brk', 'Brakes', { score: '4.00', confidence: 'low', classification: 'weak', trend: 'stable' }),
          entry('bmw', 'BMW', { scope_type: 'brand' }),
        ],
        generated_at: '2026-12-16T01:00:00Z',
      }),
    });
    const map = await screen.findByTestId('heatmap');
    expect(within(map).getAllByRole('listitem')).toHaveLength(2);
    expect(within(map).getByText('Suspension')).toBeTruthy();
    expect(within(map).getByText(T.heatmap.state.strong)).toBeTruthy();
    expect(within(map).getByText(T.heatmap.state.insufficient)).toBeTruthy();
    expect(within(map).getByText(T.heatmap.why.insufficient)).toBeTruthy();
    expect(within(map).getByRole('meter', { name: 'Suspension' }).getAttribute('aria-valuenow')).toBe('55');
    // The server's own English note is not shown as if it were our text.
    expect(screen.queryByText(/from verified evidence/)).toBeNull();
    expect(screen.queryByRole('button', { name: T.heatmap.scope.model })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: T.heatmap.scope.brand }));
    expect(within(screen.getByTestId('heatmap')).getAllByRole('listitem')).toHaveLength(1);
    expect(within(screen.getByTestId('heatmap')).getByText('BMW')).toBeTruthy();
  });

  it.each([
    [403, 'CONSENT_REQUIRED', T.heatmap.consent],
    [403, 'ENTITLEMENT_REQUIRED', T.heatmap.plan],
    [404, 'FEATURE_DISABLED', T.heatmap.off],
  ])('says why there is no heatmap (%s %s) and keeps the figures', async (status, code, text) => {
    renderPage({ 'ai.skill_heatmap': refuse(status, code) });
    expect(await screen.findByText(text)).toBeTruthy();
    expect(await screen.findByText('42')).toBeTruthy();
  });

  it('sends a shop without skills to its services', async () => {
    renderPage({ 'ai.skill_heatmap': () => ({ entries: [], generated_at: null }) });
    const link = await screen.findByRole('link', { name: T.heatmap.addServices });
    expect(link.getAttribute('href')).toBe('/en/provider/profile?tab=services');
  });

  it('never shows a figure nothing counts as 0, and asks for the chosen period', async () => {
    const calls = renderPage();
    const figures = await screen.findByTestId('insight-figures');
    expect(within(figures).getByText('42')).toBeTruthy();
    expect(within(figures).getByText('92%')).toBeTruthy();
    expect(within(figures).getByText('4.7')).toBeTruthy();
    const open = screen.getByTestId('not-counted');
    for (const k of ['profile_views', 'map_pin_views', 'directions_taps', 'requests_from_map', 'search_matches'] as const)
      expect(within(open).getByText(T.figures[k])).toBeTruthy();
    expect(within(open).queryByText('0')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));
    await waitFor(() => expect(of(calls, 'provider.insights_get')).toHaveLength(2));
    const [a, b] = of(calls, 'provider.insights_get').map((c) => c.args.query as { from: string; to: string });
    expect(a!.to).toBe(b!.to);
    expect((Date.parse(b!.to) - Date.parse(b!.from)) / 86_400_000).toBe(29);
  });
});

describe('Insights: skills (P-INS-02)', () => {
  it('lists the active skills and leaves suggested ones out', async () => {
    nav.search = 't=skills';
    renderPage({
      'provider.capabilities_list': () =>
        page([
          cap({ brand_node_id: 'bmw', model_node_id: 'm3' }),
          cap({ id: 'p', service_system_node_id: 'brk', status: 'pending_provider_approval' }),
        ]),
    });
    const list = await screen.findByTestId('skill-list');
    await waitFor(() => expect(within(list).getByText('Suspension · BMW · 3 Series')).toBeTruthy());
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(within(list).getByRole('link').getAttribute('href')).toBe('/en/provider/insights?t=skills&c=c1');
  });

  it('opens a skill with its level, rating, badge, evidence and the rule of the level', async () => {
    nav.search = 't=skills&c=c1';
    const calls = renderPage({
      'provider.capability_evidence_list': () =>
        page([
          proof('e1'),
          proof('e2', { evidence_type: 'job_log', reference: { type: 'job_log', id: 'j' } }),
          proof('e3', { status: 'revoked' }),
        ]),
      'badges.list': () =>
        page([{ id: 'b', badge_type: 'system_expert', scope_taxonomy_node_ids: ['susp'], status: 'active' } as unknown as ProviderBadge]),
    });
    const detail = await screen.findByTestId('skill-detail');
    expect(await within(detail).findByText('4.8 of 5 from 9 reviews')).toBeTruthy();
    expect(within(detail).getByText('Specialist')).toBeTruthy();
    expect(within(detail).getByText('12 pieces of evidence')).toBeTruthy();
    expect(await within(detail).findByText(T.skills.badgeActive)).toBeTruthy();
    expect(within(detail).getByText(T.skills.rules)).toBeTruthy();
    const list = await within(detail).findByTestId('evidence-list');
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    // A record with a page links to it; a job log entry has none yet.
    expect(
      within(list)
        .getAllByRole('link')
        .map((l) => l.getAttribute('href')),
    ).toEqual(['/en/provider/requests?r=ap1', '/en/provider/requests?r=ap1']);
    expect(within(list).getByText(T.skills.revoked)).toBeTruthy();
    // Counts per kind cover counted evidence only, and only once every page is read.
    expect(within(detail).getByText('Finished appointment: 1')).toBeTruthy();
    expect(of(calls, 'provider.capability_evidence_list')[0]!.args.path).toEqual({ org_id: ORG, capability_id: 'c1' });
  });

  it('gives no count per kind while evidence is still left to load', async () => {
    nav.search = 't=skills&c=c1';
    renderPage({ 'provider.capability_evidence_list': () => page([proof('e1')], 'next') });
    await screen.findByTestId('evidence-list');
    expect(screen.queryByText('Finished appointment: 1')).toBeNull();
    expect(screen.getByRole('button', { name: T.skills.loadMore })).toBeTruthy();
  });

  it('counts evidence the AI linked only after the owner confirms it', async () => {
    nav.search = 't=skills&c=c1';
    let decided = false;
    const calls = renderPage({
      'provider.capability_evidence_list': () =>
        page([
          proof('e9', {
            evidence_type: 'verified_review',
            reference: { type: 'review', id: 'r1' },
            linked_by: 'ai_mapping',
            status: decided ? 'active' : 'pending_approval',
          }),
        ]),
      'provider.gated_decide': () => {
        decided = true;
        return {};
      },
    });
    expect(await screen.findByText(T.skills.pendingText)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T.skills.confirm }));
    await waitFor(() => expect(screen.queryByText(T.skills.pendingText)).toBeNull());
    expect(screen.getByText(T.skills.decided.approve)).toBeTruthy();
    const [c] = of(calls, 'provider.gated_decide');
    expect(c!.args).toMatchObject({ path: { org_id: ORG, collection: 'evidence', record_id: 'e9' }, body: { decision: 'approve' } });
    // The level may have changed with it.
    await waitFor(() => expect(of(calls, 'provider.capabilities_list').length).toBeGreaterThan(1));
  });

  it('keeps reading possible when the plan refuses a decision', async () => {
    nav.search = 't=skills&c=c1';
    renderPage({
      'provider.capability_evidence_list': () => page([proof('e9', { linked_by: 'ai_mapping', status: 'pending_approval' })]),
      'provider.gated_decide': refuse(403, 'ENTITLEMENT_REQUIRED'),
    });
    fireEvent.click(await screen.findByRole('button', { name: T.skills.reject }));
    expect(await screen.findByText(T.decide.readOnly)).toBeTruthy();
    expect(screen.getByText(T.skills.pendingText)).toBeTruthy();
  });

  it('says when the skill of the address is gone', async () => {
    nav.search = 't=skills&c=nope';
    renderPage();
    expect(await screen.findByText(T.skills.notFound)).toBeTruthy();
  });
});

describe('Insights: improvement plan (P-INS-03)', () => {
  it('lists the steps of the shop, each with the page that does it', async () => {
    nav.search = 't=plan';
    renderPage({
      'provider.profile_get': () => ({
        ...PROFILE,
        completeness_gaps: ['location_verified', 'hours_set', 'portfolio_items'],
        measured_response_time_minutes: 200,
        response_time_target: 'within_2h',
      }),
      'reviews.org_list': () => page([{ id: 'r1' }, { id: 'r2' }]),
    });
    const list = await screen.findByTestId('plan-items');
    const links = within(list).getAllByRole('link');
    expect(links.map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      ['Answer 2 reviews', '/en/provider/reviews'],
      [T.plan.item.reply_time, '/en/provider/requests'],
      [FINISH.hours_set, '/en/provider/calendar?tab=hours'],
      [FINISH.portfolio_items, '/en/provider/portfolio'],
    ]);
    expect(within(list).getByText(/You usually reply in 3 h 20 min/)).toBeTruthy();
    expect(screen.getByRole('link', { name: T.plan.summaryLink }).getAttribute('href')).toBe('/en/provider/reviews?t=summary');
  });

  it('does not call the plan empty when it could not read the reviews', async () => {
    nav.search = 't=plan';
    renderPage({ 'reviews.org_list': refuse(503, 'UNAVAILABLE') });
    expect(await screen.findByText(T.plan.loadError)).toBeTruthy();
    expect(screen.queryByText(T.plan.empty)).toBeNull();
  });

  it('does not ask for first reviews when the shop has reviews, all of them answered', async () => {
    nav.search = 't=plan';
    renderPage({
      'provider.profile_get': () => ({ ...PROFILE, completeness_gaps: ['reviews_received'] }),
      'reviews.org_list': ({ query }) => page(query?.has_response === false ? [] : [{ id: 'r1' }]),
    });
    expect(await screen.findByText(T.plan.empty)).toBeTruthy();
    expect(screen.queryByText(T.plan.item.reviews_received)).toBeNull();
  });

  it('says when nothing is left to do', async () => {
    nav.search = 't=plan';
    renderPage();
    expect(await screen.findByText(T.plan.empty)).toBeTruthy();
  });
});

describe('Insights: AI suggestions (P-INS-04)', () => {
  beforeEach(() => {
    nav.search = 't=suggestions';
  });

  it('labels each suggestion as AI, names its setting and links Edit to it', async () => {
    const calls = renderPage({
      'ai.suggestions_list': () =>
        page([suggestion('s1', 'description'), suggestion('s2', 'logo'), suggestion('cap', 'x', { target: { type: 'review', id: 'r' } })]),
    });
    const list = await screen.findByTestId('suggestion-list');
    const rows = within(list).getAllByRole('listitem');
    // A suggestion about something else than the profile is not decided here.
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText(T.suggestions.ai)).toBeTruthy();
    expect(within(rows[0]!).getByText(T.suggestions.gap.description)).toBeTruthy();
    expect(within(rows[0]!).getByText('Text of s1')).toBeTruthy();
    expect(within(rows[0]!).getByRole('link', { name: T.suggestions.edit }).getAttribute('href')).toBe('/en/provider/profile?tab=business');
    expect(within(rows[1]!).queryByRole('link')).toBeNull();
    expect(within(rows[1]!).getByText(T.suggestions.noSetting)).toBeTruthy();
    expect(screen.getByText(T.suggestions.note)).toBeTruthy();
    expect(of(calls, 'ai.suggestions_list')[0]!.args.query).toEqual({ status: 'pending', target_type: 'organization', limit: 50 });
  });

  it('accepts without claiming that the profile changed', async () => {
    let open = true;
    const calls = renderPage({
      'ai.suggestions_list': () => page(open ? [suggestion('s1', 'description')] : []),
      'ai.suggestion_decide': () => {
        open = false;
        return {};
      },
    });
    const list = await screen.findByTestId('suggestion-list');
    fireEvent.click(within(list).getByRole('button', { name: T.suggestions.accept }));
    expect(await screen.findByText(T.suggestions.decided.accept)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Text of s1')).toBeNull());
    expect(of(calls, 'ai.suggestion_decide')[0]!.args).toMatchObject({ path: { suggestion_id: 's1' }, body: { decision: 'accept' } });
  });

  it('shows a repeated suggestion once and decides every copy of it', async () => {
    let rows = [suggestion('s1', 'description'), suggestion('s2', 'portfolio'), suggestion('s3', 'description')];
    const calls = renderPage({
      'ai.suggestions_list': () => page(rows),
      'ai.suggestion_decide': ({ path }) => {
        rows = rows.filter((r) => r.id !== path!.suggestion_id);
        return {};
      },
    });
    const list = await screen.findByTestId('suggestion-list');
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(within(list).getAllByRole('button', { name: T.suggestions.reject })[0]!);
    expect(await screen.findByText(T.suggestions.decided.reject)).toBeTruthy();
    expect(of(calls, 'ai.suggestion_decide').map((c) => c.args.path!.suggestion_id)).toEqual(['s1', 's3']);
    await waitFor(() => expect(screen.queryByText('Text of s1')).toBeNull());
    expect(screen.getByText('Text of s2')).toBeTruthy();
  });

  it('skips a copy that was decided elsewhere', async () => {
    const calls = renderPage({
      'ai.suggestions_list': () => page([suggestion('s1', 'description'), suggestion('s2', 'description')]),
      'ai.suggestion_decide': (args) => (args.path!.suggestion_id === 's1' ? refuse(409, 'INVALID_TRANSITION')() : {}),
    });
    fireEvent.click(within(await screen.findByTestId('suggestion-list')).getByRole('button', { name: T.suggestions.accept }));
    expect(await screen.findByText(T.suggestions.decided.accept)).toBeTruthy();
    expect(of(calls, 'ai.suggestion_decide').map((c) => c.args.path!.suggestion_id)).toEqual(['s1', 's2']);
  });

  it.each(['provider.coverage_list', 'provider.capabilities_list'] as const)('says when %s could not be read', async (op) => {
    renderPage({ [op]: refuse(503, 'UNAVAILABLE') });
    expect(await screen.findByText(BUNDLED.en.provider.today.loadError)).toBeTruthy();
  });

  it.each([
    [409, 'INVALID_TRANSITION', T.decide.gone],
    [403, 'ENTITLEMENT_REQUIRED', T.decide.readOnly],
    [503, 'UNAVAILABLE', T.decide.failed],
  ])('says why a decision did not count (%s %s)', async (status, code, text) => {
    renderPage({
      'ai.suggestions_list': () => page([suggestion('s1', 'description')]),
      'ai.suggestion_decide': refuse(status, code),
    });
    fireEvent.click(within(await screen.findByTestId('suggestion-list')).getByRole('button', { name: T.suggestions.reject }));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getByText('Text of s1')).toBeTruthy();
  });

  it('decides suggested skills and cars here too, with one button that asks for new ones', async () => {
    const calls = renderPage({
      'provider.capabilities_list': () =>
        page([cap({ id: 'p', service_system_node_id: 'brk', status: 'pending_provider_approval', source: 'ai_suggested' })]),
      'provider.coverage_list': () =>
        page([{ id: 'v', brand_node_id: 'bmw', status: 'pending_provider_approval', source: 'ai_suggested' }]),
      'ai.profile_helper': () => ({ id: 'job', status: 'succeeded' }),
    });
    expect(await screen.findByText('Brakes')).toBeTruthy();
    expect(await screen.findByText('BMW')).toBeTruthy();
    const ask = screen.getAllByRole('button', { name: SUG.ask });
    expect(ask).toHaveLength(1);
    const before = of(calls, 'ai.suggestions_list').length;
    fireEvent.click(ask[0]!);
    // New ones may be of any kind, so "No new suggestions" would be wrong here.
    expect(await screen.findByText(T.suggestions.askDone)).toBeTruthy();
    expect(screen.queryByText(SUG.none)).toBeNull();
    expect(of(calls, 'ai.suggestions_list').length).toBeGreaterThan(before);
  });
});
