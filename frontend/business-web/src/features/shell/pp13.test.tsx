// PP13.T2-T3 in the provider shell: a push click's ?open= goes to the notification's page (marked read) or, when the
// portal cannot place it, opens the notifications panel; the offline banner; a session that ends under an open page
// keeps the page with a notice, while a plain signed-out visit still goes to sign-in.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient, type Transport } from '@/lib/api/client';
import { ApiProvider, SESSION_ENDED_EVENT } from '@/lib/api/query';
import { FormatProvider } from '@/lib/format/client';
import { I18nProvider } from '@/lib/i18n/client';
import { BUNDLED, pickNamespaces } from '@/lib/i18n/dictionary';
import { StaticProviderContext } from './context';
import { FIXTURE_BUSINESSES, fixtureBusinesses, fixtureContext, fixtureTransport } from './fixtures';
import { HOLD_MS, ProviderShell, ShellGate } from './gate';

const nav = vi.hoisted(() => ({ pathname: '/en/provider/dashboard', search: '', push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: nav.push, replace: nav.replace, prefetch: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));

const session = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const s = {
    data: undefined as unknown,
    // dataUpdatedAt of the session read: 0 for data present from the start, the time of the answer after set().
    updatedAt: 0,
    goTo: vi.fn(),
    subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)),
    set(data: unknown) {
      s.data = data;
      s.updatedAt = Date.now() + 1;
      listeners.forEach((l) => l());
    },
  };
  return s;
});
vi.mock('@/lib/api/session', async (orig) => {
  const { useSyncExternalStore } = await import('react');
  return {
    ...(await orig<typeof import('@/lib/api/session')>()),
    useSession: () => ({
      data: useSyncExternalStore(session.subscribe, () => session.data),
      dataUpdatedAt: useSyncExternalStore(session.subscribe, () => session.updatedAt),
      isError: false,
      refetch: vi.fn(),
    }),
    loginUrl: () => '/bff/login?return_to=%2Fen%2Fprovider',
  };
});
vi.mock('@/lib/browser', async (orig) => ({ ...(await orig<typeof import('@/lib/browser')>()), goTo: session.goTo }));
// The runtime registers a service worker and keeps the push token; neither exists in jsdom.
vi.mock('@/features/pwa', async (orig) => ({ ...(await orig<typeof import('@/features/pwa')>()), PwaRuntime: () => null }));
vi.mock('./context', async (orig) => {
  const real = await orig<typeof import('./context')>();
  const { fixtureContext: ctx, FIXTURE_BUSINESSES: list } = await import('./fixtures');
  return {
    ...real,
    ProviderContextProvider: ({ children }: { children: ReactNode }) => (
      <real.StaticProviderContext value={ctx(list)}>{children}</real.StaticProviderContext>
    ),
  };
});

const ORG = FIXTURE_BUSINESSES[0]!.orgId;

beforeEach(() => {
  nav.pathname = '/en/provider/dashboard';
  nav.search = '';
  nav.replace.mockReset();
  session.goTo.mockReset();
  session.data = undefined;
  session.updatedAt = 0;
});
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
});

/** The fixture transport, with notifications.list answering `items` and the calls recorded. */
function transportWith(items: unknown[] | null) {
  const calls: { opId: string; search: string; body: unknown }[] = [];
  const base = fixtureTransport({ trialDays: 30 });
  const transport: Transport = async (r) => {
    calls.push({ opId: r.opId, search: r.search, body: r.body ? JSON.parse(String(r.body)) : null });
    if (r.opId === 'notifications.list' && items) return Response.json({ items, next_cursor: null });
    return base(r);
  };
  return { transport, calls };
}

function renderIn(ui: ReactNode, transport: Transport = fixtureTransport()) {
  const client = createApiClient({ transport });
  return render(
    <I18nProvider locale="en" resources={pickNamespaces(BUNDLED.en)}>
      <FormatProvider timeZone="UTC" distanceUnit="km">
        <ApiProvider client={client}>{ui}</ApiProvider>
      </FormatProvider>
    </I18nProvider>,
  );
}

const gate = (role: 'provider_owner' | 'provider_staff' = 'provider_owner') => (
  <StaticProviderContext value={fixtureContext(fixtureBusinesses(role))}>
    <ShellGate>
      <p>page</p>
    </ShellGate>
  </StaticProviderContext>
);

const row = (id: string, template_key: string, reference: { type: string; id: string } | null, read_at: string | null = null) => ({
  id,
  template_key,
  template_params: {},
  reference,
  read_at,
  created_at: '2026-12-18T08:00:00Z',
  organization_context_id: ORG,
});

describe('opening a notification from a push click (PP13.T2)', () => {
  it('finds it among the business notifications, marks it read and goes to its page', async () => {
    nav.search = 'open=n9';
    const { transport, calls } = transportWith([row('n9', 'review.approval_needed', { type: 'review', id: 'rev-1' })]);
    renderIn(gate('provider_manager' as 'provider_owner'), transport);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/en/provider/reviews?t=approvals&a=rev-1'));
    const list = calls.find((c) => c.opId === 'notifications.list')!;
    expect(list.search).toContain(`organization_id=${ORG}`);
    expect(list.search).toContain('limit=50');
    expect(calls.find((c) => c.opId === 'notifications.mark_read')?.body).toEqual({ ids: ['n9'] });
  });

  it('does not mark an already read notification again', async () => {
    nav.search = 'open=n9';
    const { transport, calls } = transportWith([
      row('n9', 'appointment.request_received', { type: 'appointment', id: 'ap-1' }, '2026-12-18T09:00:00Z'),
    ]);
    renderIn(gate(), transport);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/en/provider/requests?r=ap-1'));
    expect(calls.some((c) => c.opId === 'notifications.mark_read')).toBe(false);
  });

  it('opens the notifications panel and drops ?open= when the portal cannot place it', async () => {
    nav.search = 'open=gone&t=x';
    renderIn(gate(), transportWith([]).transport);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith('/en/provider/dashboard?t=x', { scroll: false }));
    expect(await screen.findByRole('region')).toBeInTheDocument();
    expect(screen.getByRole('button', { expanded: true })).toBeInTheDocument();
  });

  it('waits while ?org= is still in the address (the context switches the business first)', async () => {
    nav.search = `open=n9&org=${ORG}`;
    const { transport, calls } = transportWith([]);
    renderIn(gate(), transport);
    await screen.findByText('page');
    expect(calls.some((c) => c.opId === 'notifications.list')).toBe(false);
    expect(nav.replace).not.toHaveBeenCalled();
  });
});

describe('offline banner (PP13.T3)', () => {
  it('appears while the browser is offline and leaves when it is back', async () => {
    renderIn(gate());
    await screen.findByText('page');
    expect(screen.queryByTestId('offline-banner')).toBeNull();
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    act(() => void window.dispatchEvent(new Event('offline')));
    expect(screen.getByTestId('offline-banner')).toHaveTextContent('You are offline');
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
    act(() => void window.dispatchEvent(new Event('online')));
    expect(screen.queryByTestId('offline-banner')).toBeNull();
  });
});

describe('session ended under an open page (PP13.T3)', () => {
  const shell = () => (
    <QueryClientProvider client={new QueryClient()}>
      <ProviderShell>
        <p>page</p>
      </ProviderShell>
    </QueryClientProvider>
  );
  const signedIn = { signed_in: true, user: { id: 'u1' } };

  it('keeps the page with a notice and Sign in again, instead of leaving at once', async () => {
    session.data = signedIn;
    renderIn(shell());
    await screen.findByText('page');
    // As in the app: the event first, a render with the session read still signed in (its refetch is under way),
    // then the signed-out answer.
    act(() => void window.dispatchEvent(new Event(SESSION_ENDED_EVENT)));
    expect(screen.queryByTestId('session-ended')).toBeNull();
    act(() => session.set({ signed_in: false }));
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(screen.getByTestId('session-ended')).toHaveTextContent('Your session has ended');
    expect(session.goTo).not.toHaveBeenCalled();
    screen.getByRole('button', { name: 'Sign in again' }).click();
    expect(session.goTo).toHaveBeenCalledWith('/bff/login?return_to=%2Fen%2Fprovider');
  });

  it('goes to sign-in after the hold time, and a newer signed-in answer ends the hold', async () => {
    session.data = signedIn;
    renderIn(shell());
    await screen.findByText('page');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    act(() => void window.dispatchEvent(new Event(SESSION_ENDED_EVENT)));
    act(() => session.set({ signed_in: false }));
    expect(screen.getByTestId('session-ended')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(HOLD_MS - 1));
    expect(session.goTo).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1));
    expect(session.goTo).toHaveBeenCalledTimes(1);

    // Signed in again in another tab: the newer answer clears the notice, and a later plain sign-out leaves at once.
    session.goTo.mockReset();
    act(() => session.set(signedIn));
    expect(screen.queryByTestId('session-ended')).toBeNull();
    act(() => session.set({ signed_in: false }));
    expect(session.goTo).toHaveBeenCalledWith('/bff/login?return_to=%2Fen%2Fprovider');
  });

  it('a plain sign-out (no session-ended answer) leaves at once', async () => {
    session.data = signedIn;
    renderIn(shell());
    await screen.findByText('page');
    act(() => session.set({ signed_in: false }));
    expect(session.goTo).toHaveBeenCalledWith('/bff/login?return_to=%2Fen%2Fprovider');
    expect(screen.queryByTestId('session-ended')).toBeNull();
  });

  it('still goes to sign-in at once when the visit starts signed out', async () => {
    session.data = { signed_in: false };
    renderIn(shell());
    await waitFor(() => expect(session.goTo).toHaveBeenCalledWith('/bff/login?return_to=%2Fen%2Fprovider'));
    expect(screen.queryByText('page')).toBeNull();
  });
});
