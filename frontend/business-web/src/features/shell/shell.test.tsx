import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '@/lib/api/client';
import { ApiProvider } from '@/lib/api/query';
import { FormatProvider } from '@/lib/format/client';
import { I18nProvider } from '@/lib/i18n/client';
import { BUNDLED, pickNamespaces } from '@/lib/i18n/dictionary';
import type { Locale } from '@/lib/i18n/locales';
import { StaticProviderContext } from './context';
import { fixtureBusinesses, fixtureContext, fixtureTransport } from './fixtures';
import { NoAccess, SectionGate, ShellGate } from './gate';
import type { Business, ProviderRole } from './model';

const nav = vi.hoisted(() => ({ pathname: '/en/provider/dashboard', push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: nav.push, replace: nav.replace, prefetch: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => {
  nav.push.mockReset();
});
afterEach(() => {
  document.documentElement.removeAttribute('data-theme');
});

function renderShell({
  locale = 'en',
  role = 'provider_owner',
  businesses,
  select,
  children = <p>page</p>,
  section = 'dashboard',
}: { locale?: Locale; role?: ProviderRole; businesses?: Business[]; select?: (id: string) => void; children?: ReactNode; section?: string } = {}) {
  nav.pathname = `/${locale}/provider/${section}`;
  const list = businesses ?? fixtureBusinesses(role);
  const client = createApiClient({ transport: fixtureTransport({ trialDays: 8 }) });
  return render(
    <I18nProvider locale={locale} resources={pickNamespaces(BUNDLED[locale])}>
      <FormatProvider timeZone="Asia/Tehran" distanceUnit="km">
        <ApiProvider client={client}>
          <StaticProviderContext value={fixtureContext(list, select)}>
            <ShellGate>{children}</ShellGate>
          </StaticProviderContext>
        </ApiProvider>
      </FormatProvider>
    </I18nProvider>,
  );
}

describe('provider shell (PP2b.T2-T4)', () => {
  it('shows the owner the mockup navigation, Parts and Job log greyed out', async () => {
    renderShell();
    const navEl = screen.getByRole('navigation', { name: 'Business portal' });
    const links = within(navEl).getAllByRole('link').map((a) => a.textContent);
    expect(links).toEqual(['Dashboard', 'Requests', 'Calendar', 'Business profile', 'Portfolio', 'Reviews', 'Insights', 'Team', 'Settings']);
    expect(within(navEl).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');
    expect(within(navEl).getByRole('link', { name: 'Reviews' })).toHaveAttribute('href', '/en/provider/reviews');
    const parts = within(navEl).getByText('Parts').closest('[aria-disabled]');
    expect(parts).toHaveAttribute('aria-disabled', 'true');
    expect(parts?.tagName).toBe('SPAN');
    expect(within(navEl).getByText('Job log').closest('[aria-disabled]')).not.toBeNull();
    expect(screen.getByText('page')).toBeInTheDocument();
  });

  it('shows the verification and trial banners and the unread count', async () => {
    renderShell();
    expect(screen.getByText('Verification pending')).toBeInTheDocument();
    expect(await screen.findByText(/^8 days left\./)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Owner · switch/ })).toBeInTheDocument();
    expect(await screen.findByText('3')).toBeInTheDocument();
  });

  it('gives provider_staff only the staff sections, and S-SHARED-07 on a P+ page (acceptance)', () => {
    renderShell({
      role: 'provider_staff',
      children: (
        <SectionGate section="profile">
          <p>profile form</p>
        </SectionGate>
      ),
    });
    const links = within(screen.getByRole('navigation')).getAllByRole('link').map((a) => a.textContent);
    expect(links).toEqual(['Dashboard', 'Requests', 'Calendar', 'Reviews']);
    expect(screen.queryByText('Parts')).toBeNull();
    expect(screen.queryByText('profile form')).toBeNull();
    expect(screen.getByRole('heading', { name: "You don't have access to this page" })).toBeInTheDocument();
  });

  it('lets a member of several businesses switch and starts again on the dashboard', () => {
    const select = vi.fn();
    renderShell({ select });
    fireEvent.click(screen.getByRole('button', { name: /Owner · switch/ }));
    fireEvent.click(screen.getByRole('button', { name: /Pars Brake Centre/ }));
    expect(select).toHaveBeenCalledWith('0190a0b0-0000-7000-8000-000000000002');
    expect(nav.push).toHaveBeenCalledWith('/en/provider/dashboard');
  });

  it('offers "Create a business" to a user with no business (PP3 builds the page)', () => {
    renderShell({ businesses: [] });
    expect(screen.getByRole('heading', { name: 'You have no business on CarPal yet' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create a business' })).toHaveAttribute('href', '/en/provider/start');
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('opens the start page without a business', () => {
    renderShell({ businesses: [], section: 'start', children: <p>start form</p> });
    expect(screen.getByText('start form')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Create a business' })).toBeNull();
  });

  it('renders in Persian with Persian digits and the same structure', async () => {
    renderShell({ locale: 'fa' });
    const navEl = screen.getByRole('navigation', { name: 'پرتال کسب‌وکار' });
    expect(within(navEl).getByRole('link', { name: 'پیشخوان' })).toHaveAttribute('href', '/fa/provider/dashboard');
    expect(within(navEl).getByText('سوابق کار').closest('[aria-disabled]')).not.toBeNull();
    expect(await screen.findByText(/^۸ روز مانده است/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'English' })).toHaveAttribute('href', '/en/provider/dashboard');
  });

  it('renders the same in each theme (structure only; colours are checked by eye)', () => {
    for (const theme of ['light', 'sun', 'dark']) {
      document.documentElement.setAttribute('data-theme', theme);
      const { unmount } = renderShell();
      expect(screen.getByRole('navigation')).toBeInTheDocument();
      unmount();
    }
  });

  it('NoAccess names the way forward', () => {
    render(
      <I18nProvider locale="en" resources={pickNamespaces(BUNDLED.en)}>
        <NoAccess />
      </I18nProvider>,
    );
    expect(screen.getByText(/Ask the owner/)).toBeInTheDocument();
  });
});
