/**
 * Portfolio (PP8, P-PORT-01/02): the list shows each showcase's status and the closed visits still without one; in the
 * editor a photo is moved with the keyboard buttons and Save draft sends the new pairs; a live showcase links to its
 * public page and an owner archives it.
 */
import type { OperationId } from '@carpal/api-contracts';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
import { PortfolioPage } from './portfolio';

let search = new URLSearchParams();
const replace = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => '/en/provider/portfolio',
  useRouter: () => ({ push: vi.fn(), replace, prefetch: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => search,
}));

type Args = Record<string, unknown> & { path?: Record<string, string>; query?: Record<string, unknown>; body?: unknown; ifMatch?: string };
type Handlers = Partial<Record<OperationId, (args: Args) => unknown>>;

const ORG = FIXTURE_BUSINESSES[0]!.orgId;
const page = <T,>(items: T[]) => ({ items, next_cursor: null });

const photo = (id: string, role: 'before' | 'after', pair: string, order: number) => ({
  attachment_id: `att-${id}`,
  media_asset_id: id,
  media_type: 'image',
  role,
  pair_group_key: pair,
  display_order: order,
  caption: null,
  url: `https://cdn.example/${id}.jpg`,
  thumbnail_url: null,
  width: null,
  height: null,
});

const item = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  organization_id: ORG,
  appointment_id: `appt-${id}`,
  title: `Showcase ${id}`,
  caption: 'Front shocks replaced',
  content_locale: 'en',
  status: 'draft',
  customer_consent_status: 'not_required',
  job_date: '2026-12-01',
  tag_node_ids: [],
  service_system_node_id: null,
  service_task_node_id: null,
  ai_caption_insight_id: null,
  media: [photo('b1', 'before', 'pair-1', 0), photo('a1', 'after', 'pair-1', 1), photo('b2', 'before', 'pair-2', 2), photo('a2', 'after', 'pair-2', 3)],
  version: 4,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-02T10:00:00Z',
  ...over,
});

const closedJob = (id: string) => ({
  id,
  status: 'completed',
  requester_display: 'Sara',
  service_task: { text: 'Brake pads' },
  service_system: null,
  symptom: null,
  description: 'Brakes squeak',
  vehicle: { brand: { text: 'Peugeot' }, model: { text: '206' }, series: null, year: 2015 },
  scheduled_start: '2026-12-05T09:00:00Z',
  scheduled_end: '2026-12-05T10:00:00Z',
});

type Row = { attachment_id: string; role: string; pair_group_key: string | null; display_order: number };

function handlers(items: unknown[]): Handlers {
  // The photos as the server keeps them: (pair key, role) unique among them (media_attachments_pair_uq).
  const rows = new Map<string, Row>(
    (items as { media?: Row[] }[]).flatMap((i) => i.media ?? []).map((m) => [m.attachment_id, { ...m }]),
  );
  return {
    'provider.portfolio_list': () => page(items),
    'provider.appointments_list': () => page([closedJob('appt-p1'), closedJob('appt-new')]),
    'provider.appointments_get': () => closedJob('appt-p1'),
    'media.get': (a) => ({ id: a.path!.media_id, redaction_status: 'not_needed' }),
    'taxonomy.snapshot': () => page([]),
    'media.attachment_update': (a) => {
      const row: Row = { ...rows.get(a.path!.attachment_id!)!, ...(a.body as Partial<Row>) };
      if ([...rows.values()].some((r) => r.attachment_id !== row.attachment_id && r.role === row.role && r.pair_group_key === row.pair_group_key))
        throw new ApiProblem(422, { code: 'VALIDATION_FAILED' });
      rows.set(row.attachment_id, row);
      return row;
    },
    'provider.portfolio_archive': () => ({ ...item('p1'), status: 'archived' }),
  };
}

function renderPortfolio(role: ProviderRole, query: string, items: unknown[], extra: Handlers = {}) {
  search = new URLSearchParams(query);
  const calls: { op: string; args: Args }[] = [];
  const h = { ...handlers(items), ...extra };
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
            <PortfolioPage settings={{ pwaUrl: 'https://pwa.example' }} />
          </StaticProviderContext>
        </ApiProvider>
      </FormatProvider>
    </I18nProvider>,
  );
  return calls;
}

describe('Portfolio (PP8)', () => {
  beforeEach(() => {
    search = new URLSearchParams();
    replace.mockReset();
  });

  it('lists showcases with their status and the closed visits without one, and filters them', async () => {
    renderPortfolio('provider_owner', '', [item('p1'), item('p2', { status: 'published', customer_consent_status: 'granted' })]);
    const list = await screen.findByTestId('showcase-list');
    expect(within(list).getByText('Showcase p1')).toBeInTheDocument();
    expect(within(list).getByText('Showcase p2')).toBeInTheDocument();
    expect(within(list).getAllByText(/Customer approved/)).toHaveLength(1);
    const ready = await screen.findAllByTestId('ready-job');
    expect(ready).toHaveLength(1);
    expect(ready[0]).toHaveAttribute('href', expect.stringContaining('new=appt-new'));
    expect(screen.getByTestId('showcase-new')).toBeInTheDocument();
  });

  it('shows only the chosen state when filtered', async () => {
    renderPortfolio('provider_owner', 'f=live', [item('p1'), item('p2', { status: 'published', customer_consent_status: 'granted' })]);
    const list = await screen.findByTestId('showcase-list');
    expect(within(list).queryByText('Showcase p1')).not.toBeInTheDocument();
    expect(within(list).getByText('Showcase p2')).toBeInTheDocument();
  });

  it('moves a photo to After with the keyboard and saves the new pairs with the draft', async () => {
    const calls = renderPortfolio('provider_owner', 'i=p1', [item('p1')]);
    const board = await screen.findByTestId('photo-board');
    const b2 = await waitFor(() => {
      const li = board.querySelector<HTMLElement>('[data-attachment="att-b2"]');
      expect(li).not.toBeNull();
      return li!;
    });
    fireEvent.click(within(b2).getByRole('button', { name: 'Move to After' }));
    expect(await screen.findByText('Moved to After, place 3.')).toBeInTheDocument();
    const save = screen.getByTestId('save-draft');
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    expect(await screen.findByText('Draft saved.')).toBeInTheDocument();
    const updates = calls.filter((c) => c.op === 'media.attachment_update').map((c) => ({ id: c.args.path!.attachment_id, body: c.args.body }));
    expect(updates).toEqual([
      { id: 'att-a2', body: { role: 'after', pair_group_key: 't-att-a2', display_order: 2 } },
      { id: 'att-b2', body: { role: 'after', pair_group_key: 't-att-b2', display_order: 3 } },
      { id: 'att-a2', body: { role: 'after', pair_group_key: 'pair-2', display_order: 2 } },
      { id: 'att-b2', body: { role: 'after', pair_group_key: 'pair-3', display_order: 3 } },
    ]);
    // Nothing else changed: the caption and tags are not sent.
    expect(calls.map((c) => c.op)).not.toContain('provider.portfolio_update');
  });

  it('swaps two Before photos with Move earlier, keeps the focus on the moves and saves', async () => {
    const calls = renderPortfolio('provider_owner', 'i=p1', [item('p1')]);
    const board = await screen.findByTestId('photo-board');
    const b2 = await waitFor(() => {
      const li = board.querySelector<HTMLElement>('[data-attachment="att-b2"]');
      expect(li).not.toBeNull();
      return li!;
    });
    fireEvent.click(within(b2).getByRole('button', { name: 'Move earlier' }));
    expect(await screen.findByText('Moved to Before, place 1.')).toBeInTheDocument();
    // First in its column now: Move earlier is off, so the focus is on Move later.
    await waitFor(() => expect(document.activeElement).toBe(within(b2).getByRole('button', { name: 'Move later' })));
    const save = screen.getByTestId('save-draft');
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    expect(await screen.findByText('Draft saved.')).toBeInTheDocument();
    const finals = calls
      .filter((c) => c.op === 'media.attachment_update' && !(c.args.body as { pair_group_key: string }).pair_group_key.startsWith('t-'))
      .map((c) => ({ id: c.args.path!.attachment_id, body: c.args.body }));
    expect(finals).toEqual([
      { id: 'att-b2', body: { role: 'before', pair_group_key: 'pair-1', display_order: 0 } },
      { id: 'att-b1', body: { role: 'before', pair_group_key: 'pair-2', display_order: 2 } },
    ]);
  });

  it('links a live showcase to its public page and archives it after asking', async () => {
    const calls = renderPortfolio('provider_owner', 'i=p1', [item('p1', { status: 'published', customer_consent_status: 'granted' })]);
    const link = await screen.findByTestId('view-public');
    expect(link).toHaveAttribute('href', 'https://pwa.example/en/post/p1');
    fireEvent.click(screen.getByTestId('archive'));
    expect(screen.getByText(/Customers will no longer see it/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('archive-confirm'));
    await waitFor(() => expect(replace).toHaveBeenCalled());
    const archive = calls.find((c) => c.op === 'provider.portfolio_archive')!;
    expect(archive.args.path).toEqual({ org_id: ORG, item_id: 'p1' });
    expect(replace.mock.calls[0]![0]).not.toContain('i=p1');
  });

  it('lets staff see a showcase but not archive it', async () => {
    renderPortfolio('provider_staff', 'i=p1', [item('p1', { status: 'published', customer_consent_status: 'granted' })]);
    expect(await screen.findByTestId('view-public')).toBeInTheDocument();
    expect(screen.queryByTestId('archive')).not.toBeInTheDocument();
  });
});
