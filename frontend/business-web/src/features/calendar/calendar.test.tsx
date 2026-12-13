/**
 * Calendar (PP6, P-CAL-01, P-CAL-02): the day on two lifts (two lanes from capacity max 2), time off on the grid, staff
 * see time off read-only, and a manager who blocks days is shown the confirmed visits that fall on them.
 */
import type { Appointment, OperationId } from '@carpal/api-contracts';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StaticProviderContext, type ProviderRole } from '@/features/shell';
import { fixtureBusinesses, fixtureContext } from '@/features/shell/fixtures';
import type { ApiClient } from '@/lib/api/client';
import { EtagCache } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';
import { ApiProvider } from '@/lib/api/query';
import { OperationGate } from '@/lib/api/retry';
import { addDaysIso, todayIso } from '@/lib/format/jalali';
import { FormatProvider } from '@/lib/format/client';
import { I18nProvider } from '@/lib/i18n/client';
import { BUNDLED, NAMESPACES, pickNamespaces } from '@/lib/i18n/dictionary';
import { CalendarPage } from './calendar';

let search = new URLSearchParams();
vi.mock('next/navigation', () => ({
  usePathname: () => '/en/provider/calendar',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => search,
}));

type Args = Record<string, unknown> & { path?: Record<string, string>; query?: Record<string, unknown>; body?: unknown };
type Handlers = Partial<Record<OperationId, (args: Args) => unknown>>;

const page = <T,>(items: T[], next: string | null = null) => ({ items, next_cursor: next });
const DAY = '2026-12-16';
const later = addDaysIso(todayIso('UTC', Date.now()), 10);

const location = {
  id: 'loc',
  name: 'Main shop',
  address_line_1: 'Valiasr 1',
  is_primary: true,
  status: 'active',
  timezone: 'UTC',
  version: 1,
};

const visit = (o: Partial<Appointment>): Appointment =>
  ({
    id: 'v',
    status: 'confirmed',
    created_at: '2026-12-01T06:00:00Z',
    vehicle: {
      id: 'car',
      brand: { text: 'Peugeot', locale: 'en' },
      model: { text: '206', locale: 'en' },
      series: null,
      year: 2015,
      nickname: null,
    },
    safety_flag: false,
    urgency_level: 'medium',
    confirmed_start_at: `${DAY}T09:00:00Z`,
    confirmed_end_at: `${DAY}T10:00:00Z`,
    proposed_start_at: null,
    service_task: null,
    service_system: null,
    symptom: { text: 'Brake noise', locale: 'en' },
    estimated_duration_minutes: 60,
    allowed_transitions: [],
    provider_location: { id: 'loc', timezone: 'UTC' },
    ...o,
  }) as Appointment;

function handlers(): Handlers {
  return {
    'org.locations_list': () => page([location]),
    'provider.calendar': () => ({
      from: DAY,
      to: DAY,
      appointments: [visit({ id: 'one' }), visit({ id: 'two', symptom: { text: 'Oil change', locale: 'en' } })],
      time_off: [{ id: 'off', start_at: `${DAY}T14:00:00Z`, end_at: `${DAY}T16:00:00Z`, reason: 'Inventory', status: 'active' }],
      capacity: [
        { location_id: 'loc', start_at: `${DAY}T09:00:00Z`, end_at: `${DAY}T10:00:00Z`, used: 2, max: 2 },
        { location_id: 'loc', start_at: `${DAY}T10:00:00Z`, end_at: `${DAY}T11:00:00Z`, used: 0, max: 2 },
      ],
    }),
    'provider.appointments_list': () => page([]),
    'availability.time_off_list': () => page([]),
    'availability.time_off_create': (a) => ({
      time_off: { id: 'new', ...(a.body as object), status: 'active' },
      conflicting_appointment_ids: ['one', 'two'],
    }),
    'provider.appointments_get': (a) => visit({ id: a.path!.appointment_id }),
  };
}

function renderCalendar(role: ProviderRole, query: string) {
  search = new URLSearchParams(query);
  const calls: { op: string; args: Args }[] = [];
  const h = handlers();
  const api = vi.fn(async (opId: string, args: Args = {}) => {
    calls.push({ op: opId, args });
    const fn = h[opId as OperationId];
    if (!fn) throw new ApiProblem(501, { code: 'NOT_IMPLEMENTED' });
    return fn(args);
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
            <CalendarPage />
          </StaticProviderContext>
        </ApiProvider>
      </FormatProvider>
    </I18nProvider>,
  );
  return calls;
}

describe('Calendar (PP6)', () => {
  beforeEach(() => {
    search = new URLSearchParams();
  });

  it('shows the day on two lifts, the load and the time off, always for one location', async () => {
    const calls = renderCalendar('provider_owner', `view=day&d=${DAY}`);
    const day = await screen.findByTestId(`day-${DAY}`);
    await waitFor(() => expect(within(day).getAllByTestId('calendar-visit')).toHaveLength(2));
    expect(day.getAttribute('data-lanes')).toBe('2');
    const lanes = within(day)
      .getAllByTestId('calendar-visit')
      .map((v) => v.getAttribute('data-lane'))
      .sort();
    expect(lanes).toEqual(['0', '1']);
    expect(within(day).getAllByTestId('calendar-visit')[0]!.getAttribute('href')).toMatch(/^\/en\/provider\/requests\?s=upcoming&r=/);
    expect(within(day).getByTestId('time-off-band')).toBeInTheDocument();
    expect(screen.getByTestId('day-load')).toHaveTextContent('2 of 4 booked');
    expect(screen.getByText('Lift 2')).toBeInTheDocument();
    const cal = calls.find((c) => c.op === 'provider.calendar')!;
    expect(cal.args.query).toMatchObject({ from: DAY, to: DAY, location_id: 'loc' });
  });

  it('asks for the seven days of the week', async () => {
    const calls = renderCalendar('provider_owner', `d=${DAY}`);
    await screen.findByTestId('calendar-grid');
    // English weeks start on Monday: 2026-12-14 to 2026-12-20.
    await waitFor(() =>
      expect(calls.find((c) => c.op === 'provider.calendar')?.args.query).toMatchObject({ from: '2026-12-14', to: '2026-12-20' }),
    );
    expect(screen.getByTestId('day-head-2026-12-14')).toBeInTheDocument();
    expect(screen.getByTestId('day-head-2026-12-20')).toBeInTheDocument();
  });

  it('lets staff see time off but not block days', async () => {
    renderCalendar('provider_staff', 'tab=timeoff');
    expect(await screen.findByText('Only owners and managers can block time.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Block these days' })).not.toBeInTheDocument();
    expect(await screen.findByText('No time off is planned.')).toBeInTheDocument();
  });

  it('blocks whole days and lists the confirmed visits that fall on them', async () => {
    const calls = renderCalendar('provider_manager', 'tab=timeoff');
    const from = await screen.findByLabelText('First day');
    fireEvent.change(from, { target: { value: later } });
    fireEvent.change(screen.getByLabelText(/Last day/), { target: { value: addDaysIso(later, 2) } });
    fireEvent.click(screen.getByRole('button', { name: 'Block these days' }));
    const conflicts = await screen.findByTestId('time-off-conflicts');
    await waitFor(() => expect(within(conflicts).getAllByRole('link')).toHaveLength(2));
    expect(screen.getByText('2 booked visits fall on these days')).toBeInTheDocument();
    const create = calls.find((c) => c.op === 'availability.time_off_create')!;
    expect(create.args.body).toEqual({
      location_id: 'loc',
      start_at: `${later}T00:00:00.000Z`,
      end_at: `${addDaysIso(later, 3)}T00:00:00.000Z`,
    });
  });

  it('refuses a reversed range without asking the server', async () => {
    const calls = renderCalendar('provider_owner', 'tab=timeoff');
    fireEvent.change(await screen.findByLabelText('First day'), { target: { value: later } });
    fireEvent.change(screen.getByLabelText(/Last day/), { target: { value: addDaysIso(later, -1) } });
    fireEvent.click(screen.getByRole('button', { name: 'Block these days' }));
    expect(await screen.findByText('The last day cannot be before the first day.')).toBeInTheDocument();
    expect(calls.some((c) => c.op === 'availability.time_off_create')).toBe(false);
  });
});
