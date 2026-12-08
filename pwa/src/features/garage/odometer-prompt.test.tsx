// PB-09 (DOM): the monthly odometer prompt — the card while Vehicle.odometer_prompt.due, Skip this month
// (vehicles.odometer_prompt_skip), the notice's deep link opening the reading sheet, Save writing a reading, a
// back-dated reading, nothing shown once the prompt is answered, and the Farsi (RTL) texts.
import type { Vehicle } from '@carpal/api-contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { navigation } from '../../../tests/support/next-navigation';
import { renderApp, signedIn, type Handlers } from '../../../tests/support/render-app';
import { notificationDestination } from '@/features/notifications';
import { GarageScreen } from './garage-screen';
import { readingTime } from './odometer-prompt';

vi.mock('next/navigation', () => import('../../../tests/support/next-navigation'));
vi.mock('next/link', () => import('../../../tests/support/next-link'));

const V1 = '0195f3b1-6a2b-7c3d-8e4f-0000000000e1';

function vehicle(o: Partial<Vehicle> = {}): Vehicle {
  return {
    id: V1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    version: 3,
    nickname: 'Silver',
    brand_node_id: null,
    model_node_id: null,
    year: 2008,
    mileage_km: 152400,
    owner_type: 'user',
    owner_id: 'u1',
    vin_present: false,
    vin_last4: null,
    vin_decode_status: 'not_provided',
    vin_decoded_at: null,
    status: 'active',
    profile_completeness: 70,
    assigned_driver: null,
    open_issue_count: 0,
    next_reminder_due: null,
    primary_photo_url: null,
    duplicate_vin_warning: false,
    odometer_prompt: { due: true, due_since: '2026-11-01T08:00:00Z' },
    ...o,
  } as Vehicle;
}

function handlers(v: Vehicle) {
  return {
    'vehicles.list': () => ({ items: [v], next_cursor: null }),
    'vehicles.get': () => v,
    'subscription.me_get': () => ({ plan: { plan_key: 'individual_free', max_vehicles: 5 }, usage: { active_vehicles: 1 } }),
    'vehicles.transfers_list': () => ({ items: [], next_cursor: null }),
    'vehicles.mileage_list': () => ({ items: [], next_cursor: null }),
    'issues.list': () => ({ items: [], next_cursor: null }),
    'reminders.list': () => ({ items: [], next_cursor: null }),
    'service_records.list': () => ({ items: [], next_cursor: null }),
    'taxonomy.snapshot': () => ({ items: [], next_cursor: null }),
    'vehicles.mileage_add': vi.fn((_a: Record<string, unknown>) => ({ id: 'm1' })),
    'vehicles.odometer_prompt_skip': vi.fn((_a: Record<string, unknown>) => ({ ok: true })),
  } satisfies Handlers;
}

beforeEach(() => {
  navigation.reset(`/en/garage/${V1}/overview`);
  localStorage.clear();
});

describe('PB-09 monthly odometer prompt', () => {
  it('shows the card while due; Skip this month calls the operation and writes no reading', async () => {
    const h = handlers(vehicle());
    renderApp(<GarageScreen vehicleId={V1} tab="overview" />, { locale: 'en', session: signedIn(), handlers: h });
    expect(await screen.findByText("Time for this month's odometer reading")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Skip this month' }));
    await waitFor(() => expect(h['vehicles.odometer_prompt_skip']).toHaveBeenCalledTimes(1));
    expect(h['vehicles.odometer_prompt_skip'].mock.calls[0]![0]).toMatchObject({ path: { vehicle_id: V1 } });
    expect(h['vehicles.mileage_add']).not.toHaveBeenCalled();
    expect(await screen.findByText('Skipped until next month')).toBeInTheDocument();
  });

  it('shows no card once the prompt is answered', async () => {
    renderApp(<GarageScreen vehicleId={V1} tab="overview" />, {
      locale: 'en',
      session: signedIn(),
      handlers: handlers(vehicle({ odometer_prompt: { due: false, due_since: null } })),
    });
    expect(await screen.findByRole('heading', { level: 2, name: 'Silver' })).toBeInTheDocument();
    expect(screen.queryByText("Time for this month's odometer reading")).not.toBeInTheDocument();
  });

  it('the notice links to the reading sheet; Save writes a reading of today', async () => {
    const href = notificationDestination({ template_key: 'vehicle.odometer_prompt', reference: { type: 'vehicle', id: V1 } }, 'en');
    expect(href).toEqual({ kind: 'href', href: `/en/garage/${V1}/overview?modal=odometer` });
    navigation.reset(`/en/garage/${V1}/overview?modal=odometer`);
    const h = handlers(vehicle());
    const before = Date.now();
    renderApp(<GarageScreen vehicleId={V1} tab="overview" />, { locale: 'en', session: signedIn(), handlers: h });
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('New mileage'), { target: { value: '153900' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h['vehicles.mileage_add']).toHaveBeenCalledTimes(1));
    const body = (h['vehicles.mileage_add'].mock.calls[0]![0] as { body: { mileage_km: number; recorded_at: string } }).body;
    expect(body.mileage_km).toBe(153900);
    expect(Date.parse(body.recorded_at)).toBeGreaterThanOrEqual(before - 1000);
  });

  it('asks before a lower reading of today, but takes a lower reading of an earlier day', async () => {
    navigation.reset(`/en/garage/${V1}/overview?modal=odometer`);
    const h = handlers(vehicle());
    renderApp(<GarageScreen vehicleId={V1} tab="overview" />, { locale: 'en', session: signedIn(), handlers: h });
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('New mileage'), { target: { value: '150000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Mileage went down — correct a typo?')).toBeInTheDocument();
    expect(h['vehicles.mileage_add']).not.toHaveBeenCalled();
    const year = within(dialog).getByRole('combobox', { name: 'Date of the reading Year' });
    fireEvent.change(year, { target: { value: String(new Date().getUTCFullYear() - 1) } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h['vehicles.mileage_add']).toHaveBeenCalledTimes(1));
    const body = (h['vehicles.mileage_add'].mock.calls[0]![0] as { body: { mileage_km: number; recorded_at: string } }).body;
    expect(body).toMatchObject({ mileage_km: 150000 });
    expect(body.recorded_at).toMatch(new RegExp(`^${new Date().getUTCFullYear() - 1}-\\d\\d-\\d\\dT12:00:00.000Z$`));
  });

  it('speaks Farsi right to left', async () => {
    navigation.reset(`/fa/garage/${V1}/overview`);
    renderApp(<GarageScreen vehicleId={V1} tab="overview" />, { locale: 'fa', session: signedIn(), handlers: handlers(vehicle()) });
    expect(await screen.findByText('زمان ثبت کیلومتر این ماه')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'رد کردن این ماه' })).toBeInTheDocument();
    // The mileage stays a left-to-right number inside the right-to-left page.
    fireEvent.click(screen.getByRole('button', { name: 'ثبت کیلومتر' }));
    expect(await screen.findByLabelText('کارکرد تازه')).toHaveAttribute('dir', 'ltr');
  });

  it('dates a reading of today now and an earlier reading at noon UTC', () => {
    const now = new Date('2026-12-08T09:30:00Z');
    expect(readingTime('2026-12-08', '2026-12-08', now)).toBe('2026-12-08T09:30:00.000Z');
    expect(readingTime('2026-11-20', '2026-12-08', now)).toBe('2026-11-20T12:00:00.000Z');
  });
});
