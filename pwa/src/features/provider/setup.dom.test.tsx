// PW8 (DOM): "Set up this phone" never asks for notification permission on load, picks the business and records the
// device as set up; a business notification link (?open=, from a push or the personal list) opens the right
// Workshop page; a refused business call rechecks the memberships and says the business is gone.
import type { Membership } from '@carpal/api-contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { navigation } from '../../../tests/support/next-navigation';
import { renderApp, signedIn, type Handlers } from '../../../tests/support/render-app';
import { ApiProblem } from '@/lib/api/problem';
import { BUNDLED } from '@/lib/i18n/dictionary';
import { refusedBusinessCall, WorkshopProvider } from './context';
import { WorkshopNotifications } from './notifications';
import { WorkshopSetup } from './setup';
import { WorkshopGate } from './shell';

vi.mock('next/navigation', () => import('../../../tests/support/next-navigation'));
vi.mock('next/link', () => import('../../../tests/support/next-link'));
vi.mock('@/lib/browser-nav', () => ({ goTo: vi.fn() }));

const EN = BUNDLED.en.provider;
const ORG_A = '0195f3b1-6a2b-7c3d-8e4f-0000000000a1';
const ORG_B = '0195f3b1-6a2b-7c3d-8e4f-0000000000b2';
const KEY = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';

const membership = (role: Membership['role'], orgId = ORG_A, name = 'Reza Auto Suspension'): Membership =>
  ({
    id: `m-${orgId}-${role}`,
    created_at: '',
    updated_at: '',
    version: 1,
    role,
    status: 'active',
    joined_at: '2026-11-01T10:00:00Z',
    organization: {
      id: orgId,
      name,
      organization_type: 'provider',
      slug: null,
      logo_url: null,
      status: 'active',
      verification_status: 'pending',
    },
  }) as Membership;

const page = <T,>(items: T[]) => ({ items, next_cursor: null });

beforeEach(() => {
  localStorage.clear();
  navigation.reset('/en/provider/setup');
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  Reflect.deleteProperty(window, 'isSecureContext');
});

describe('Set up this phone (PW-SYS-01, PW8.T3)', () => {
  it('shows the four steps and never asks for notification permission on load', async () => {
    const requestPermission = vi.fn(async () => 'granted');
    vi.stubGlobal('PushManager', function PushManager() {});
    vi.stubGlobal(
      'Notification',
      Object.assign(function Notification() {}, { permission: 'default', requestPermission }),
    );
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: new Promise(() => undefined) } });

    renderApp(
      <WorkshopProvider>
        <WorkshopGate>
          <WorkshopSetup />
        </WorkshopGate>
      </WorkshopProvider>,
      {
        locale: 'en',
        session: signedIn('Reza'),
        vapidPublicKey: KEY,
        handlers: { 'me.memberships_list': () => page([membership('provider_owner'), membership('provider_staff', ORG_B, 'Second Shop')]) },
      },
    );
    for (const title of [EN.setup.business.title, EN.setup.install.title, EN.setup.push.title, EN.setup.theme.title])
      expect(await screen.findByRole('heading', { name: new RegExp(title) })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: EN.setup.push.button })).toBeInTheDocument();
    expect(requestPermission).not.toHaveBeenCalled();

    // Step 1: the business radio follows the choice.
    const group = screen.getByRole('radiogroup', { name: EN.setup.business.title });
    const second = within(group).getByRole('radio', { name: /Second Shop/ });
    expect(second).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(second);
    await waitFor(() => expect(second).toHaveAttribute('aria-checked', 'true'));
    expect(second).toHaveAttribute('tabindex', '0');
    // One tab stop; the arrow keys move the choice.
    fireEvent.keyDown(group, { key: 'ArrowDown' });
    await waitFor(() => expect(within(group).getByRole('radio', { name: /Reza Auto Suspension/ })).toHaveAttribute('aria-checked', 'true'));
    expect(second).toHaveAttribute('tabindex', '-1');
    expect(requestPermission).not.toHaveBeenCalled();

    // Done: this device is set up, then Today.
    fireEvent.click(screen.getByRole('button', { name: EN.setup.done }));
    expect(localStorage.getItem('cp:ws:setup')).toBe('done');
    expect(navigation.pathname).toBe('/en/provider/today');
  });

  it('says push comes later when there is no VAPID key', async () => {
    renderApp(
      <WorkshopProvider>
        <WorkshopGate>
          <WorkshopSetup />
        </WorkshopGate>
      </WorkshopProvider>,
      { locale: 'en', session: signedIn('Reza'), handlers: { 'me.memberships_list': () => page([membership('provider_owner')]) } },
    );
    expect(await screen.findByText(EN.setup.push.later)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: EN.setup.push.button })).toBeNull();
  });
});

describe('business notification links (PW8.T2)', () => {
  const notification = {
    id: 'n1',
    event_type: 'appointment_request_received',
    category: 'appointments',
    priority: 'normal',
    template_key: 'appointment.request_received',
    template_params: {},
    locale: 'en',
    organization_context_id: ORG_A,
    reference: { type: 'appointment', id: 'apt-9' },
    read_at: null,
    created_at: '2026-11-25T08:00:00Z',
  };
  const handlers: Handlers = {
    'me.memberships_list': () => page([membership('provider_owner'), membership('provider_owner', ORG_B, 'Second Shop')]),
    'notifications.list': () => page([notification]),
    'notifications.mark_read': () => ({ ok: true }),
  };
  const view = (
    <WorkshopProvider>
      <WorkshopGate>
        <WorkshopNotifications />
      </WorkshopGate>
    </WorkshopProvider>
  );

  it('opens the request a push names and marks it read', async () => {
    navigation.reset('/en/provider/notifications?open=n1');
    const { api } = renderApp(view, { locale: 'en', session: signedIn('Reza'), handlers });
    await waitFor(() => expect(navigation.pathname).toBe('/en/provider/requests/apt-9'));
    expect(api.calls.find((c) => c.opId === 'notifications.mark_read')!.args.body).toEqual({ ids: ['n1'] });
  });

  it('switches to the business the push came from first', async () => {
    navigation.reset(`/en/provider/notifications?open=n1&org=${ORG_B}`);
    const { api } = renderApp(view, { locale: 'en', session: signedIn('Reza'), handlers });
    await waitFor(() => expect(navigation.pathname).toBe('/en/provider/requests/apt-9'));
    const lists = api.calls.filter((c) => c.opId === 'notifications.list');
    expect(lists.at(-1)!.args.query).toMatchObject({ organization_id: ORG_B });
  });

  it('stays on the list for an id this business does not have', async () => {
    navigation.reset('/en/provider/notifications?open=gone');
    renderApp(view, { locale: 'en', session: signedIn('Reza'), handlers });
    await waitFor(() => expect(navigation.search).toBe(''));
    expect(navigation.pathname).toBe('/en/provider/notifications');
  });
});

describe('membership removed (PW8.T4)', () => {
  it('counts only refused business calls', () => {
    const refused = new ApiProblem(403, { code: 'FORBIDDEN' });
    expect(refusedBusinessCall(['provider.profile_get', '/x', {}, null], refused)).toBe(true);
    expect(refusedBusinessCall(['notifications.list', '/x', { organization_id: ORG_A }, null], refused)).toBe(true);
    expect(refusedBusinessCall(['notifications.list', '/x', {}, null], refused)).toBe(false);
    expect(refusedBusinessCall(['me.memberships_list', '/x', {}, null], refused)).toBe(false);
    expect(refusedBusinessCall(['provider.profile_get', '/x', {}, null], new ApiProblem(500, {}))).toBe(false);
    expect(refusedBusinessCall(['provider.profile_get'], new Error('x'))).toBe(false);
  });

  it('rechecks the memberships after a refused call and says the business is gone', async () => {
    let removed = false;
    navigation.reset(`/en/provider/notifications?org=${ORG_A}`);
    renderApp(view(), {
      locale: 'en',
      session: signedIn('Reza'),
      handlers: {
        'me.memberships_list': () =>
          page(
            removed
              ? [membership('provider_owner', ORG_B, 'Second Shop')]
              : [membership('provider_owner'), membership('provider_owner', ORG_B, 'Second Shop')],
          ),
        'notifications.list': () => {
          removed = true;
          throw new ApiProblem(403, { code: 'FORBIDDEN' });
        },
      },
    });
    expect(await screen.findByText(EN.gate.removed.replace('{{name}}', 'Reza Auto Suspension'))).toBeInTheDocument();
  });

  function view() {
    return (
      <WorkshopProvider>
        <WorkshopGate>
          <WorkshopNotifications />
        </WorkshopGate>
      </WorkshopProvider>
    );
  }
});
