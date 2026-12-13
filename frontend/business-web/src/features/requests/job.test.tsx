/**
 * PP5b (PP5 T3-T4, P-REQ-02): a booked visit's job in the request detail: the status actions the server allows, the
 * Awaiting parts dialog, the disabled parts actions (PRV-GD-11), Close job with system, part line with part number,
 * costs, warranty and internal note; the workshop segment; the assigned staff (owner and manager assign and remove,
 * staff read); the private customer notes (no vehicle id, edits send the version, delete only for P+).
 */
import type { Appointment, OperationId, Participant } from '@carpal/api-contracts';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
import { RequestsPage } from './requests';

const nav = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/en/provider/requests',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));

type Args = Record<string, unknown> & { path?: Record<string, string>; query?: Record<string, unknown>; body?: unknown; ifMatch?: string };
type Handlers = Partial<Record<OperationId, (args: Args) => unknown>>;

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();

const job = (o: Partial<Appointment> = {}): Appointment =>
  ({
    id: 'job',
    created_at: at(-2),
    version: 4,
    status: 'in_progress',
    requester_display: 'Neda R.',
    provider_location: { id: 'loc1', timezone: 'UTC' },
    vehicle: {
      id: 'v',
      brand: { text: 'Peugeot', locale: 'en' },
      model: { text: '206', locale: 'en' },
      series: null,
      year: 2015,
      nickname: null,
    },
    triage_status: 'not_provided',
    safety_flag: false,
    service_system: { text: 'Brakes', locale: 'en' },
    service_task: null,
    symptom: null,
    description: 'Squeal when braking',
    content_locale: 'en',
    urgency_level: 'medium',
    customer_expectations: null,
    time_windows: [],
    proposed_start_at: null,
    confirmed_start_at: at(-1),
    estimated_duration_minutes: 90,
    consent_to_share_history: false,
    cancellation_reason: null,
    allowed_transitions: ['awaiting_parts', 'ready_for_pickup', 'completed', 'cancelled'],
    ...o,
  }) as Appointment;

const page = <T,>(items: T[]) => ({ items, next_cursor: null });

const person = (o: Partial<Participant>): Participant => ({
  id: 'p-req',
  user_id: 'u-neda',
  display_name: 'Neda R.',
  organization_id: null,
  participant_role: 'requester',
  status: 'active',
  ...o,
});

const node = (id: string, name: string) => ({
  id,
  type: 'service_system',
  name: { text: name, locale: 'en' },
  status: 'active',
  sort_order: 0,
});

function renderJob(handlers: Handlers, role: ProviderRole = 'provider_owner') {
  const calls: { opId: string; args: Args }[] = [];
  let current = job();
  const all: Handlers = {
    'provider.appointments_list': () => page([current]),
    'provider.appointments_get': () => current,
    'provider.notes_list': () => page([]),
    'pre_visit.provider_get': () => {
      throw new ApiProblem(404, { code: 'NOT_FOUND' });
    },
    'provider.participants_list': () =>
      page([
        person({}),
        person({ id: 'p-tech', user_id: 'u-reza', display_name: 'Reza', organization_id: 'org', participant_role: 'technician' }),
      ]),
    'provider.customer_notes_list': () => page([]),
    'org.members_list': () =>
      page([
        {
          membership_id: 'm1',
          version: 1,
          user_id: 'u-reza',
          full_name: 'Reza K.',
          display_name: 'Reza',
          email: 'r@x',
          role: 'provider_staff',
          status: 'active',
          joined_at: null,
        },
        {
          membership_id: 'm2',
          version: 1,
          user_id: 'u-mina',
          full_name: 'Mina S.',
          display_name: 'Mina',
          email: 'm@x',
          role: 'provider_manager',
          status: 'active',
          joined_at: null,
        },
        {
          membership_id: 'm3',
          version: 1,
          user_id: null,
          full_name: null,
          display_name: null,
          email: 'new@x',
          role: 'provider_staff',
          status: 'invited',
          joined_at: null,
        },
      ]),
    'taxonomy.snapshot': (args) =>
      args.query?.type === 'service_system' ? page([node('sys-brakes', 'Brakes'), node('sys-engine', 'Engine')]) : page([]),
    'provider.appointments_transition': (args) => {
      const to = (args.body as { to: Appointment['status'] }).to;
      current = job({
        status: to,
        version: current.version + 1,
        allowed_transitions: [],
        ...(to === 'completed' ? { completed_at: at(0), service_record_id: 'rec-1' } : {}),
      });
      return current;
    },
    'provider.note_create': () => ({ id: 'n1' }),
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
          <StaticProviderContext value={fixtureContext(fixtureBusinesses(role))}>
            <RequestsPage />
          </StaticProviderContext>
        </ApiProvider>
      </FormatProvider>
    </I18nProvider>,
  );
  return calls;
}

const sent = (calls: { opId: string; args: Args }[], opId: string) => calls.filter((c) => c.opId === opId).map((c) => c.args);

beforeEach(() => {
  nav.search = 's=workshop&r=job';
});

describe('Job in the request detail (PP5.T3)', () => {
  it('lists checked-in cars in the workshop segment and shows the job actions the server allows', async () => {
    const calls = renderJob({});
    const panel = await screen.findByTestId('job-panel');
    expect(sent(calls, 'provider.appointments_list')[0]?.query).toMatchObject({ group: 'in_progress' });
    expect(within(panel).getByRole('button', { name: 'Ready for pickup' })).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Awaiting parts' })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Car arrived' })).toBeNull();
    // PRV-GD-11: the parts actions are shown, disabled.
    expect(within(screen.getByTestId('parts-soon')).getByRole('button', { name: 'Find parts' })).toBeDisabled();

    fireEvent.click(within(panel).getByRole('button', { name: 'Ready for pickup' }));
    await waitFor(() =>
      expect(sent(calls, 'provider.appointments_transition')).toEqual([expect.objectContaining({ body: { to: 'ready_for_pickup' } })]),
    );
  });

  it('sets Awaiting parts with the note from the dialog', async () => {
    const calls = renderJob({});
    const panel = await screen.findByTestId('job-panel');
    fireEvent.click(within(panel).getByRole('button', { name: 'Awaiting parts' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Note for the customer'), { target: { value: 'Pads ordered' } });
    fireEvent.click(within(dialog).getByTestId('job-sheet-submit'));
    await waitFor(() => expect(sent(calls, 'provider.appointments_transition')[0]?.body).toMatchObject({ to: 'awaiting_parts' }));
    expect(JSON.stringify(sent(calls, 'provider.appointments_transition')[0]?.body)).toContain('Pads ordered');
  });

  it('closes the job with system, part line, costs, warranty and an internal note', async () => {
    const calls = renderJob({});
    const panel = await screen.findByTestId('job-panel');
    fireEvent.click(within(panel).getByRole('button', { name: 'Close job' }));
    const form = await screen.findByTestId('close-job');
    // The system is prefilled from the request's label once the list is in.
    await waitFor(() => expect(within(form).getByLabelText(/Service category/)).toHaveValue('sys-brakes'));
    fireEvent.change(within(form).getByLabelText('Labour'), { target: { value: '40' } });
    fireEvent.change(within(form).getByLabelText('Parts'), { target: { value: '25.50' } });
    expect(within(form).getByTestId('close-total')).toHaveTextContent('65.5');
    fireEvent.click(within(form).getByRole('button', { name: 'Add a part' }));
    fireEvent.change(within(form).getByLabelText('Part'), { target: { value: 'Brake pads' } });
    fireEvent.change(within(form).getByLabelText('Part number'), { target: { value: 'BP-206-F' } });
    fireEvent.change(within(form).getByLabelText('Warranty note'), { target: { value: '6 months' } });
    fireEvent.change(within(form).getByLabelText('Internal note'), { target: { value: 'Check rear drums next time' } });
    fireEvent.click(within(form).getByTestId('close-submit'));

    await screen.findByTestId('job-closed');
    expect(sent(calls, 'provider.appointments_transition')[0]?.body).toEqual({
      to: 'completed',
      final_cost: { amount: '65.5', currency: 'USD' },
      service_record: {
        service_system_node_id: 'sys-brakes',
        parts_used: [{ name: 'Brake pads', part_number: 'BP-206-F', quantity: 1 }],
        cost_breakdown: { labor: '40', parts: '25.50' },
        warranty_note: '6 months',
      },
    });
    expect(sent(calls, 'provider.note_create')[0]?.body).toEqual({
      note_type: 'internal',
      body: 'Check rear drums next time',
      content_locale: 'en',
    });
    expect(screen.getByText('The service record is on the customer’s car.')).toBeInTheDocument();
  });

  it('says on the closed job when the internal note did not save (no toasts)', async () => {
    renderJob({
      'provider.note_create': () => {
        throw new ApiProblem(500, { code: 'INTERNAL' });
      },
    });
    fireEvent.click(within(await screen.findByTestId('job-panel')).getByRole('button', { name: 'Close job' }));
    const form = await screen.findByTestId('close-job');
    await waitFor(() => expect(within(form).getByLabelText(/Service category/)).toHaveValue('sys-brakes'));
    fireEvent.change(within(form).getByLabelText('Internal note'), { target: { value: 'x' } });
    fireEvent.click(within(form).getByTestId('close-submit'));
    expect(await screen.findByText('The job is closed, but the internal note was not saved.')).toBeInTheDocument();
  });

  it('still saves the note when Close job answers 409 because the job is already closed (lost answer)', async () => {
    let closed = false;
    const calls = renderJob({
      'provider.appointments_transition': () => {
        closed = true;
        throw new ApiProblem(409, { code: 'INVALID_TRANSITION' });
      },
      'provider.appointments_get': () =>
        closed ? job({ status: 'completed', version: 5, allowed_transitions: [], completed_at: at(0), service_record_id: 'rec-1' }) : job(),
    });
    fireEvent.click(within(await screen.findByTestId('job-panel')).getByRole('button', { name: 'Close job' }));
    const form = await screen.findByTestId('close-job');
    await waitFor(() => expect(within(form).getByLabelText(/Service category/)).toHaveValue('sys-brakes'));
    fireEvent.change(within(form).getByLabelText('Internal note'), { target: { value: 'Pads replaced' } });
    fireEvent.click(within(form).getByTestId('close-submit'));
    await screen.findByTestId('job-closed');
    expect(sent(calls, 'provider.note_create')[0]?.body).toMatchObject({ note_type: 'internal', body: 'Pads replaced' });
  });

  it('drops the Close job form and frees the actions when the job changed meanwhile', async () => {
    let moved = false;
    renderJob({
      'provider.appointments_transition': () => {
        moved = true;
        throw new ApiProblem(409, { code: 'INVALID_TRANSITION' });
      },
      'provider.appointments_get': () =>
        moved ? job({ status: 'awaiting_parts', version: 5, allowed_transitions: ['in_progress', 'cancelled'] }) : job(),
    });
    fireEvent.click(within(await screen.findByTestId('job-panel')).getByRole('button', { name: 'Close job' }));
    const form = await screen.findByTestId('close-job');
    await waitFor(() => expect(within(form).getByLabelText(/Service category/)).toHaveValue('sys-brakes'));
    fireEvent.click(within(form).getByTestId('close-submit'));
    await waitFor(() => expect(screen.queryByTestId('close-job')).toBeNull());
    const panel = await screen.findByTestId('job-panel');
    expect(within(panel).getByRole('alert')).toHaveTextContent(/This job changed meanwhile/);
    expect(within(panel).getByRole('button', { name: 'Start work' })).toBeEnabled();
  });
});

describe('Team side (PP5.T4)', () => {
  it('lets the owner assign an active member and remove one', async () => {
    const calls = renderJob({ 'provider.participant_add': () => ({}), 'provider.participant_remove': () => ({ ok: true }) });
    const team = await screen.findByTestId('job-team');
    expect(await within(team).findByText('Reza')).toBeInTheDocument();
    const form = await within(team).findByTestId('assign-form');
    const member = within(form).getByLabelText('Team member');
    await waitFor(() => expect(within(member).getAllByRole('option')).toHaveLength(3)); // placeholder, Reza, Mina (not the invite)
    fireEvent.change(member, { target: { value: 'u-mina' } });
    fireEvent.change(within(form).getByLabelText('Role'), { target: { value: 'service_advisor' } });
    fireEvent.click(within(form).getByTestId('assign-submit'));
    await waitFor(() =>
      expect(sent(calls, 'provider.participant_add')[0]?.body).toEqual({ user_id: 'u-mina', participant_role: 'service_advisor' }),
    );
    fireEvent.click(within(team).getByRole('button', { name: 'Remove Reza' }));
    await waitFor(() => expect(sent(calls, 'provider.participant_remove')[0]?.path).toMatchObject({ participant_id: 'p-tech' }));
  });

  it('shows staff the assigned people without the assign form', async () => {
    const calls = renderJob({}, 'provider_staff');
    const team = await screen.findByTestId('job-team');
    expect(await within(team).findByText('Only the owner or a manager can change who is assigned.')).toBeInTheDocument();
    expect(within(team).queryByTestId('assign-form')).toBeNull();
    expect(sent(calls, 'org.members_list')).toHaveLength(0);
  });

  it('keeps private notes on the requester, without a vehicle id, and edits with the version', async () => {
    const calls = renderJob(
      {
        'provider.customer_notes_list': () =>
          page([
            {
              id: 'cn1',
              created_at: at(-3),
              updated_at: at(-3),
              version: 2,
              customer_user_id: 'u-neda',
              body: 'Prefers calls',
              author_user_id: 'u-x',
              status: 'active',
            },
          ]),
        'provider.customer_note_create': () => ({}),
        'provider.customer_note_update': () => ({}),
      },
      'provider_staff',
    );
    const notes = await screen.findByTestId('customer-notes');
    expect(await within(notes).findByText('Prefers calls')).toBeInTheDocument();
    expect(sent(calls, 'provider.customer_notes_list')[0]?.query).toMatchObject({ customer_user_id: 'u-neda' });
    // Staff edit but do not delete (P+).
    expect(within(notes).queryByRole('button', { name: 'Delete' })).toBeNull();

    fireEvent.change(within(notes).getByLabelText('New note'), { target: { value: 'Owns two cars' } });
    fireEvent.click(within(notes).getByTestId('customer-note-add'));
    await waitFor(() =>
      expect(sent(calls, 'provider.customer_note_create')[0]?.body).toEqual({ customer_user_id: 'u-neda', body: 'Owns two cars' }),
    );

    fireEvent.click(within(notes).getByRole('button', { name: /^Edit note: / }));
    fireEvent.change(within(notes).getByLabelText('Edit note'), { target: { value: 'Prefers text messages' } });
    fireEvent.click(within(notes).getByTestId('customer-note-save'));
    await waitFor(() =>
      expect(sent(calls, 'provider.customer_note_update')[0]).toMatchObject({
        path: { note_id: 'cn1' },
        body: { body: 'Prefers text messages' },
        ifMatch: '"v2"',
      }),
    );
  });

  it('adds an internal note to the request', async () => {
    const calls = renderJob({});
    const box = await screen.findByTestId('internal-notes');
    fireEvent.change(within(box).getByLabelText('New internal note'), { target: { value: 'Customer waits in the lounge' } });
    fireEvent.click(within(box).getByTestId('internal-note-add'));
    await waitFor(() =>
      expect(sent(calls, 'provider.note_create')[0]?.body).toEqual({
        note_type: 'internal',
        body: 'Customer waits in the lounge',
        content_locale: 'en',
      }),
    );
  });
});
