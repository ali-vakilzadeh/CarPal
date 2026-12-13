/**
 * Business profile (PP7, P-PROF-01..05): the set-up's business form saves in place with one "Save changes" and says the
 * change is live, certifications are listed with the status the server returns and added by a manager, and a draft
 * business publishes from the preview.
 */
import type { OperationId } from '@carpal/api-contracts';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SetupSettings } from '@/features/onboarding';
import { StaticProviderContext, type ProviderRole } from '@/features/shell';
import { FIXTURE_BUSINESSES, fixtureBusinesses, fixtureContext } from '@/features/shell/fixtures';
import type { ApiClient } from '@/lib/api/client';
import { EtagCache } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';
import { ApiProvider } from '@/lib/api/query';
import { OperationGate } from '@/lib/api/retry';
import { FormatProvider } from '@/lib/format/client';
import { I18nProvider } from '@/lib/i18n/client';
import { BUNDLED, NAMESPACES, pickNamespaces } from '@/lib/i18n/dictionary';
import { ProfilePage } from './profile';

let search = new URLSearchParams();
vi.mock('next/navigation', () => ({
  usePathname: () => '/en/provider/profile',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => search,
}));

type Args = Record<string, unknown> & { path?: Record<string, string>; query?: Record<string, unknown>; body?: unknown; ifMatch?: string };
type Handlers = Partial<Record<OperationId, (args: Args) => unknown>>;

const ORG = FIXTURE_BUSINESSES[0]!.orgId;
const page = <T,>(items: T[]) => ({ items, next_cursor: null });
const SETTINGS: SetupSettings = {
  center: { lat: 35.7, lng: 51.4 },
  zoom: 12,
  smsCodes: ['+98'],
  country: 'IR',
  timeZone: 'UTC',
  styleUrl: null,
  pwaUrl: 'https://pwa.example',
};

const org = {
  id: ORG,
  name: 'Reza Auto Suspension',
  slug: 'reza-auto',
  contact_phone: '+989121234567',
  contact_email: 'shop@example.com',
  verification_status: 'pending',
  version: 3,
};

const profile = (status: 'published' | 'draft') => ({
  provider_type: 'independent_mechanic',
  description_translations: { en: 'All European cars' },
  languages_spoken: ['en'],
  price_tier: 'mid',
  contact_channels: [{ type: 'phone', value: '+989121234567', preferred: true }],
  service_modes: ['in_shop'],
  warranty_offered: false,
  public_status: status,
  profile_completeness: 80,
  completeness_gaps: [],
  version: 7,
});

const cert = {
  id: 'c1',
  certification_type: 'industry',
  name: 'Suspension systems course',
  issuer: 'Training centre',
  verification_status: 'pending',
  status: 'active',
  version: 1,
};

function handlers(status: 'published' | 'draft'): Handlers {
  return {
    'org.get': () => org,
    'provider.profile_get': () => profile(status),
    'org.locations_list': () => page([]),
    'provider.profile_put': (a) => ({ ...profile(status), ...(a.body as object), version: 8 }),
    'provider.certifications_list': () => page([cert]),
    'provider.certification_create': (a) => ({ id: 'c2', ...(a.body as object), verification_status: 'pending', status: 'active' }),
    'provider.publish': () => ({ ...profile('published') }),
  };
}

function renderProfile(role: ProviderRole, query: string, status: 'published' | 'draft' = 'published', extra: Handlers = {}) {
  search = new URLSearchParams(query);
  const calls: { op: string; args: Args }[] = [];
  const h = { ...handlers(status), ...extra };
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
            <ProfilePage settings={SETTINGS} />
          </StaticProviderContext>
        </ApiProvider>
      </FormatProvider>
    </I18nProvider>,
  );
  return calls;
}

describe('Business profile (PP7)', () => {
  beforeEach(() => {
    search = new URLSearchParams();
  });

  it('edits the description in the set-up form, saves it in place and says it is live', async () => {
    const calls = renderProfile('provider_owner', '');
    const field = await screen.findByLabelText('About the business in English (optional)');
    expect(screen.queryByRole('button', { name: 'Save and finish later' })).not.toBeInTheDocument();
    expect(screen.getByTestId('live-note')).toHaveTextContent('what you save here shows to customers at once');
    fireEvent.change(field, { target: { value: 'BMW and Mercedes suspension' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Changes saved. Customers see them now.')).toBeInTheDocument();
    const put = calls.find((c) => c.op === 'provider.profile_put')!;
    expect(put.args.ifMatch).toBe('"v7"');
    expect(put.args.body).toMatchObject({ description_translations: { en: 'BMW and Mercedes suspension' } });
    // An unchanged name and contact do not touch the organization; no terms or consents for an existing business.
    expect(calls.map((c) => c.op)).not.toContain('org.update');
    expect(calls.map((c) => c.op)).not.toContain('onboarding.accept_terms');
    expect(calls.map((c) => c.op)).not.toContain('onboarding.update');
  });

  it('lists certifications with their review status and adds one', async () => {
    const calls = renderProfile('provider_manager', 'tab=certifications');
    const row = await screen.findByTestId('certification');
    expect(within(row).getByText('In review')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add a certificate' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add certificate' }));
    expect(await screen.findByText(/Enter the certificate's name/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Certificate name'), { target: { value: 'Bosch brake systems' } });
    fireEvent.change(screen.getByLabelText('Issued by'), { target: { value: 'Bosch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Manufacturer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add certificate' }));
    expect(await screen.findByText(/Certificate added/)).toBeInTheDocument();
    const create = calls.find((c) => c.op === 'provider.certification_create')!;
    expect(create.args.body).toEqual({ certification_type: 'manufacturer', name: 'Bosch brake systems', issuer: 'Bosch' });
    expect(create.args.idempotencyKey).toEqual(expect.any(String));
  });

  it('sends a corrected certificate with a new idempotency key after the server refused the first', async () => {
    let first = true;
    const calls = renderProfile('provider_owner', 'tab=certifications', 'published', {
      'provider.certification_create': (a) => {
        if (first) {
          first = false;
          throw new ApiProblem(422, { code: 'VALIDATION_FAILED', errors: [{ pointer: '/issued_at', code: 'in_future' }] });
        }
        return { id: 'c2', ...(a.body as object), verification_status: 'pending', status: 'active' };
      },
    });
    await screen.findByTestId('certification');
    fireEvent.click(screen.getByRole('button', { name: 'Add a certificate' }));
    fireEvent.change(screen.getByLabelText('Certificate name'), { target: { value: 'Bosch brake systems' } });
    fireEvent.change(screen.getByLabelText('Issued by'), { target: { value: 'Bosch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add certificate' }));
    expect(await screen.findByText(/not added/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add certificate' }));
    expect(await screen.findByText(/Certificate added/)).toBeInTheDocument();
    const keys = calls.filter((c) => c.op === 'provider.certification_create').map((c) => c.args.idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('resends a certificate with the same key after a lost answer, so it cannot be added twice', async () => {
    let first = true;
    const calls = renderProfile('provider_owner', 'tab=certifications', 'published', {
      'provider.certification_create': (a) => {
        if (first) {
          first = false;
          throw new ApiProblem(0, { code: 'NETWORK' });
        }
        return { id: 'c2', ...(a.body as object), verification_status: 'pending', status: 'active' };
      },
    });
    await screen.findByTestId('certification');
    fireEvent.click(screen.getByRole('button', { name: 'Add a certificate' }));
    fireEvent.change(screen.getByLabelText('Certificate name'), { target: { value: 'Bosch brake systems' } });
    fireEvent.change(screen.getByLabelText('Issued by'), { target: { value: 'Bosch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add certificate' }));
    expect(await screen.findByText(/not added/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add certificate' }));
    expect(await screen.findByText(/Certificate added/)).toBeInTheDocument();
    const keys = calls.filter((c) => c.op === 'provider.certification_create').map((c) => c.args.idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it('keeps the key and asks to check the list when the key already carries another certificate', async () => {
    let lists = 0;
    const calls = renderProfile('provider_owner', 'tab=certifications', 'published', {
      'provider.certifications_list': () => {
        lists += 1;
        return page([cert]);
      },
      'provider.certification_create': () => {
        throw new ApiProblem(422, { code: 'IDEMPOTENCY_KEY_REUSED' });
      },
    });
    await screen.findByTestId('certification');
    const before = lists;
    fireEvent.click(screen.getByRole('button', { name: 'Add a certificate' }));
    fireEvent.change(screen.getByLabelText('Certificate name'), { target: { value: 'Bosch brake systems' } });
    fireEvent.change(screen.getByLabelText('Issued by'), { target: { value: 'Bosch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add certificate' }));
    expect(await screen.findByText(/may already have been added/)).toBeInTheDocument();
    await waitFor(() => expect(lists).toBeGreaterThan(before));
    fireEvent.click(screen.getByRole('button', { name: 'Add certificate' }));
    await waitFor(() => expect(calls.filter((c) => c.op === 'provider.certification_create')).toHaveLength(2));
    const keys = calls.filter((c) => c.op === 'provider.certification_create').map((c) => c.args.idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
  });

  it('publishes a draft business from the preview', async () => {
    const calls = renderProfile('provider_owner', 'tab=preview', 'draft');
    fireEvent.click(await screen.findByRole('button', { name: 'Publish my business' }));
    await waitFor(() => expect(calls.map((c) => c.op)).toContain('provider.publish'));
  });

  it('offers no publish once the profile is public, and links the public page', async () => {
    renderProfile('provider_owner', 'tab=preview');
    const link = await screen.findByRole('link', { name: 'Open your public page' });
    expect(link).toHaveAttribute('href', 'https://pwa.example/en/shop/reza-auto');
    expect(screen.queryByRole('button', { name: 'Publish my business' })).not.toBeInTheDocument();
  });
});
