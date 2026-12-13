/**
 * Requests master-detail (PP5.T2): the list never chooses a request by itself (opening one moves a new request to
 * provider_reviewing), safety-critical requests come first, "Load more" reads the next page, and a chosen request
 * (?r=) is opened into provider_reviewing once.
 */
import type { Appointment, OperationId } from '@carpal/api-contracts';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StaticProviderContext } from '@/features/shell';
import { fixtureBusinesses, fixtureContext } from '@/features/shell/fixtures';
import type { ApiClient } from '@/lib/api/client';
import { EtagCache } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';
import { ApiProvider } from '@/lib/api/query';
import { OperationGate } from '@/lib/api/retry';
import { FormatProvider } from '@/lib/format/client';
import { I18nProvider } from '@/lib/i18n/client';
import { BUNDLED, NAMESPACES, pickNamespaces } from '@/lib/i18n/dictionary';
import { RequestsPage } from './requests';

const nav = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/en/provider/requests',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));

type Args = Record<string, unknown> & { path?: Record<string, string>; query?: Record<string, unknown>; body?: unknown };
type Handlers = Partial<Record<OperationId, (args: Args) => unknown>>;

const DAY = 86_400_000;
const future = (days: number, hourUtc: number) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return d.toISOString();
};

const apt = (o: Partial<Appointment> = {}): Appointment =>
  ({
    id: 'sara',
    created_at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    version: 1,
    status: 'requested',
    requester_display: 'Sara M.',
    provider_location: { id: 'loc1', timezone: 'UTC' },
    vehicle: {
      id: 'v',
      brand: { text: 'BMW', locale: 'en' },
      model: { text: '320i', locale: 'en' },
      series: { text: 'E90', locale: 'en' },
      year: 2012,
      nickname: null,
    },
    triage_status: 'not_provided',
    safety_flag: false,
    service_system: null,
    service_task: null,
    symptom: { text: 'Front suspension noise', locale: 'en' },
    description: 'Knock from the front right over bumps',
    content_locale: 'en',
    urgency_level: 'medium',
    customer_expectations: null,
    time_windows: [{ id: 'w1', start_at: future(2, 9), end_at: future(2, 12), priority: 1 }],
    proposed_start_at: null,
    confirmed_start_at: null,
    estimated_duration_minutes: null,
    consent_to_share_history: false,
    cancellation_reason: null,
    allowed_transitions: ['provider_reviewing', 'confirmed', 'alternative_proposed', 'cancelled'],
    ...o,
  }) as Appointment;

const page = <T,>(items: T[], next: string | null = null) => ({ items, next_cursor: next });

function renderPage(handlers: Handlers) {
  const calls: { opId: string; args: Args }[] = [];
  const all: Handlers = {
    'provider.notes_list': () => page([]),
    'provider.calendar': () => ({ from: '', to: '', appointments: [], time_off: [], capacity: [] }),
    'pre_visit.provider_get': () => {
      throw new ApiProblem(404, { code: 'NOT_FOUND' });
    },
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
            <RequestsPage />
          </StaticProviderContext>
        </ApiProvider>
      </FormatProvider>
    </I18nProvider>,
  );
  return calls;
}

const newPage = () =>
  page([
    apt({ id: 'plain', created_at: new Date(Date.now() - 5 * 3_600_000).toISOString() }),
    apt({ id: 'urgent', urgency_level: 'safety_critical', requester_display: 'Ali K.' }),
    apt({ id: 'prop', status: 'alternative_proposed', proposed_start_at: future(3, 10) }),
  ]);

beforeEach(() => {
  nav.search = '';
});

describe('Requests list (PP5.T2, P-REQ-01)', () => {
  it('lists New safety-critical first, links each card to ?r= and opens nothing by itself', async () => {
    const calls = renderPage({ 'provider.appointments_list': newPage });
    const list = await screen.findByTestId('request-list');
    const links = within(list).getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute('href', '/en/provider/requests?r=urgent');
    expect(links[1]).toHaveAttribute('href', '/en/provider/requests?r=plain');
    expect(screen.getByText('Choose a request to see it here.')).toBeInTheDocument();
    expect(calls.some((c) => c.opId === 'provider.appointments_transition' || c.opId === 'provider.appointments_get')).toBe(false);
  });

  it('keeps the segment in the address and shows Proposed from the same read', async () => {
    nav.search = 's=proposed';
    const calls = renderPage({ 'provider.appointments_list': newPage });
    const list = await screen.findByTestId('request-list');
    expect(
      within(list)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href')),
    ).toEqual(['/en/provider/requests?s=proposed&r=prop']);
    expect(calls.filter((c) => c.opId === 'provider.appointments_list').map((c) => c.args.query?.group)).toEqual(['new']);
  });

  it('reads the next page with the cursor on Load more', async () => {
    const calls = renderPage({
      'provider.appointments_list': (a) =>
        a.query?.cursor === 'c2' ? page([apt({ id: 'second', requester_display: 'Kian' })]) : page([apt({ id: 'first' })], 'c2'),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(within(screen.getByTestId('request-list')).getAllByRole('link')).toHaveLength(2));
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    expect(calls.filter((c) => c.opId === 'provider.appointments_list').map((c) => c.args.query?.cursor)).toEqual([undefined, 'c2']);
  });

  it('says when a segment is empty, in the Web UI words', async () => {
    renderPage({ 'provider.appointments_list': () => page([]) });
    expect(await screen.findByText('No new requests. New ones appear here and on the dashboard.')).toBeInTheDocument();
  });
});

describe('Chosen request (PP5.T2, P-REQ-02)', () => {
  it('opens a new request into provider_reviewing once and shows the safety banner', async () => {
    nav.search = 'r=urgent';
    let current = apt({ id: 'urgent', urgency_level: 'safety_critical' });
    const calls = renderPage({
      'provider.appointments_list': newPage,
      'provider.appointments_get': () => current,
      'provider.appointments_transition': (a) => {
        current = {
          ...current,
          status: (a.body as { to: Appointment['status'] }).to,
          version: 2,
          allowed_transitions: ['confirmed', 'alternative_proposed', 'cancelled'],
        };
        return current;
      },
    });
    const detail = await screen.findByTestId('request-detail');
    expect(within(detail).getByText(BUNDLED.en.provider.requests.detail.safetyTitle)).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.opId === 'provider.appointments_transition')).toHaveLength(1));
    const move = calls.find((c) => c.opId === 'provider.appointments_transition')!;
    expect(move.args.path).toMatchObject({ appointment_id: 'urgent' });
    expect(move.args.body).toMatchObject({ to: 'provider_reviewing' });
    const selected = within(screen.getByTestId('request-list')).getAllByRole('link')[0]!;
    expect(selected.className).toContain('is-selected');
  });
});
