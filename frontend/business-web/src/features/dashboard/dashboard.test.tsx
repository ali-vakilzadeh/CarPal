/**
 * Dashboard (PP5.T1, P-DASH-01): counters, today's appointments safety-critical first, completeness and the
 * first-weeks checklist; staff never ask for the P+ reads (insights, review approvals), an owner does.
 */
import type { Appointment, OperationId } from '@carpal/api-contracts';
import { render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StaticProviderContext, type ProviderRole } from '@/features/shell';
import { fixtureBusinesses, fixtureContext } from '@/features/shell/fixtures';
import type { ApiClient } from '@/lib/api/client';
import { EtagCache } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';
import { ApiProvider } from '@/lib/api/query';
import { OperationGate } from '@/lib/api/retry';
import { FormatProvider } from '@/lib/format/client';
import { I18nProvider } from '@/lib/i18n/client';
import { BUNDLED, NAMESPACES, pickNamespaces } from '@/lib/i18n/dictionary';
import { DashboardPage } from './dashboard';
import { finishItems, floorJobs, pageCount, splitMinutes } from './model';

vi.mock('next/navigation', () => ({
  usePathname: () => '/en/provider/dashboard',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

type Args = Record<string, unknown> & { path?: Record<string, string>; query?: Record<string, unknown> };
type Handlers = Partial<Record<OperationId, (args: Args) => unknown>>;

const page = <T,>(items: T[], next: string | null = null) => ({ items, next_cursor: next });

const job = (o: Partial<Appointment>): Appointment =>
  ({
    id: 'j',
    created_at: new Date(Date.now() - 3_600_000).toISOString(),
    status: 'confirmed',
    vehicle: {
      id: 'v',
      brand: { text: 'Peugeot', locale: 'en' },
      model: { text: '206', locale: 'en' },
      series: null,
      year: 2015,
      nickname: null,
    },
    safety_flag: false,
    urgency_level: 'medium',
    confirmed_start_at: new Date().toISOString(),
    proposed_start_at: null,
    service_task: null,
    service_system: null,
    symptom: { text: 'Brake noise', locale: 'en' },
    estimated_duration_minutes: 60,
    ...o,
  }) as Appointment;

const handlers: Handlers = {
  'provider.profile_get': () => ({
    profile_completeness: 60,
    completeness_gaps: ['hours_set', 'portfolio_items', 'reviews'],
    measured_response_time_minutes: 95,
  }),
  'provider.appointments_list': (a) => {
    switch (a.query?.group) {
      case 'new':
        return page([job({ id: 'n1', status: 'requested', urgency_level: 'safety_critical' }), job({ id: 'n2', status: 'requested' })]);
      case 'today':
        return page([job({ id: 'calm' }), job({ id: 'brakes', urgency_level: 'safety_critical' })]);
      case 'in_progress':
        return page([job({ id: 'calm' }), job({ id: 'lift', status: 'in_progress' })]);
      default:
        return page([]);
    }
  },
  'reviews.org_list': () => page([{ id: 'r1' }]),
  'review_approvals.list': () => page([{ id: 'a1' }]),
  'ai.suggestions_list': () => page([{ id: 's1' }, { id: 's2' }]),
  'provider.insights_get': () => ({ profile_views: 120, requests_received: 9, directions_taps: 14 }),
};

function renderDashboard(role: ProviderRole) {
  const calls: string[] = [];
  const api = vi.fn(async (opId: string, args: Args = {}) => {
    calls.push(opId);
    const h = handlers[opId as OperationId];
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
          <StaticProviderContext value={fixtureContext(fixtureBusinesses(role))}>
            <DashboardPage />
          </StaticProviderContext>
        </ApiProvider>
      </FormatProvider>
    </I18nProvider>,
  );
  return calls;
}

describe('Dashboard (PP5.T1)', () => {
  it('shows the counters, today safety-critical first, completeness and the checklist to an owner', async () => {
    const calls = renderDashboard('provider_owner');
    const jobs = await screen.findByTestId('todays-appointments');
    const links = within(jobs).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/en/provider/requests?s=upcoming&r=brakes',
      '/en/provider/requests?s=upcoming&r=calm',
      '/en/provider/requests?s=workshop&r=lift', // checked in: the workshop segment (PP5b)
    ]);
    expect(await screen.findByText('1 safety-critical')).toBeInTheDocument();
    expect(await screen.findByText('1 review without a reply · 1 approval request')).toBeInTheDocument();
    expect(screen.getByText('Profile 60% complete')).toBeInTheDocument();
    const finish = screen.getByTestId('finish-items');
    expect(
      within(finish)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href')),
    ).toEqual(['/en/provider/profile', '/en/provider/portfolio']);
    expect(await screen.findByTestId('dashboard-figures')).toHaveTextContent('120');
    expect(calls).toContain('provider.insights_get');
    expect(calls).toContain('review_approvals.list');
  });

  it('opens the reviews page on its Approvals tab when only approvals are waiting (PP9)', async () => {
    const own = handlers['reviews.org_list'];
    handlers['reviews.org_list'] = () => page([]);
    try {
      renderDashboard('provider_owner');
      const caption = await screen.findByText('1 approval request');
      expect(caption.closest('a')).toHaveAttribute('href', '/en/provider/reviews?t=approvals');
    } finally {
      handlers['reviews.org_list'] = own;
    }
  });

  it('opens the waiting AI suggestions in Insights (PP11)', async () => {
    renderDashboard('provider_owner');
    const caption = await screen.findByText(BUNDLED.en.web.dashboard.suggestionsWaiting);
    expect(caption.closest('a')).toHaveAttribute('href', '/en/provider/insights?t=suggestions');
  });

  it('tells staff who decides the AI suggestions, without a link to a page they cannot open (PP11)', async () => {
    renderDashboard('provider_staff');
    const caption = await screen.findByText(BUNDLED.en.web.dashboard.suggestionsStaff);
    expect(caption.closest('a')).toBeNull();
  });

  it('never asks staff for the P+ reads', async () => {
    const calls = renderDashboard('provider_staff');
    await screen.findByTestId('todays-appointments');
    await waitFor(() => expect(calls).toContain('ai.suggestions_list'));
    expect(await screen.findByText('1 review without a reply')).toBeInTheDocument();
    expect(calls).not.toContain('provider.insights_get');
    expect(calls).not.toContain('review_approvals.list');
    expect(screen.queryByTestId('dashboard-figures')).not.toBeInTheDocument();
  });
});

describe('dashboard model', () => {
  it('counts a page without a total and splits waiting times', () => {
    expect(pageCount(page([1, 2]), String)).toBe('2');
    expect(pageCount(page([1, 2], 'c'), String)).toBe('2+');
    expect(pageCount(undefined, String)).toBeNull();
    expect(splitMinutes(130)).toEqual({ h: 2, m: 10 });
  });

  it('lists each job once, safety-critical first', () => {
    const a = job({ id: 'a' });
    const b = job({ id: 'b', safety_flag: true });
    expect(floorJobs([a], [a, b]).map((j) => j.id)).toEqual(['b', 'a']);
  });

  it('keeps only the gaps the shop can act on, each with its section', () => {
    expect(finishItems(['reviews', 'portfolio_items', 'hours_set'])).toEqual([
      { gap: 'hours_set', section: 'profile' },
      { gap: 'portfolio_items', section: 'portfolio' },
    ]);
  });
});
