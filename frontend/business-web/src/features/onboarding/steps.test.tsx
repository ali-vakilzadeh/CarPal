// PP3b: steps 3 and 4 with the real providers and a fake typed client. What the owner declares is written without a
// source (the backend makes it self-declared and active); an AI suggestion (pending_provider_approval) is listed apart,
// never among what the business offers, and becomes active only through the owner's Approve (provider.gated_decide).
// The strict E2E run covers the self-declared writes against the backend; the pending path is covered here and by
// backend/apps/testing/ai.int.test.ts (the profile helper's sink writes pending rows).
import type { OperationId } from '@carpal/api-contracts';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '@/lib/api/client';
import { EtagCache } from '@/lib/api/client';
import { OperationGate } from '@/lib/api/retry';
import { ApiProblem } from '@/lib/api/problem';
import { ApiProvider } from '@/lib/api/query';
import { FormatProvider } from '@/lib/format/client';
import { I18nProvider } from '@/lib/i18n/client';
import { BUNDLED, NAMESPACES, pickNamespaces } from '@/lib/i18n/dictionary';
import BrandsStep from './brands-step';
import type { SetupData } from './onboarding';
import ServicesStep from './services-step';

vi.mock('next/navigation', () => ({
  usePathname: () => '/en/provider/start',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

type Args = Record<string, unknown> & { path?: Record<string, string>; query?: Record<string, string>; body?: unknown };
type Handlers = Partial<Record<OperationId, (args: Args) => unknown>>;

const node = (id: string, name: string, type: string, parent: string | null = null) => ({
  id,
  type,
  parent_id: parent,
  name: { text: name, language: 'en' },
  status: 'active',
  sort_order: 0,
});

function renderStep(ui: ReactNode, handlers: Handlers) {
  const calls: { opId: string; args: Args }[] = [];
  const api = vi.fn(async (opId: string, args: Args = {}) => {
    calls.push({ opId, args });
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
        <ApiProvider client={client}>{ui}</ApiProvider>
      </FormatProvider>
    </I18nProvider>,
  );
  return calls;
}

const taxonomy = (args: Args) => {
  const q = args.query ?? {};
  const all = [
    node('sys-brakes', 'Brakes', 'service_system'),
    node('sys-engine', 'Engine', 'service_system'),
    node('task-pads', 'Brake pads', 'service_task', 'sys-brakes'),
    node('b-kia', 'Kia', 'vehicle_brand'),
    node('b-bmw', 'BMW', 'vehicle_brand'),
    node('m-rio', 'Rio', 'vehicle_model', 'b-kia'),
  ];
  return { items: all.filter((n) => n.type === q.type && (!q.parent_id || n.parent_id === q.parent_id)), next_cursor: null };
};

const data = {} as SetupData;

describe('step 3: what you repair (PP3b)', () => {
  it('lists an AI suggestion apart from what is offered and activates it only on Approve (acceptance)', async () => {
    let suggestionStatus = 'pending_provider_approval';
    const onDone = vi.fn(async () => undefined);
    const calls = renderStep(<ServicesStep orgId="org-1" data={data} onDone={onDone} />, {
      'taxonomy.snapshot': taxonomy,
      'provider.service_categories_list': () => ({ items: [], next_cursor: null }),
      'provider.capabilities_list': () => ({
        items: [
          {
            id: 'cap-ai',
            service_system_node_id: 'sys-engine',
            experience_level: 'intermediate',
            source: 'ai_suggested',
            status: suggestionStatus,
          },
        ],
        next_cursor: null,
      }),
      'provider.gated_decide': (args) => {
        suggestionStatus = 'active';
        return { id: args.path!.record_id, status: 'active' };
      },
      'provider.service_category_create': (a) => ({ id: 'cat', status: 'active', ...(a.body as object) }),
    });
    const list = await screen.findByRole('list', { name: 'Suggestions waiting for you' });
    expect(within(list).getByText('Engine')).toBeInTheDocument();
    // Not chosen, not offered: the Engine chip is free and nothing is listed as a chosen repair.
    expect(screen.getByRole('button', { name: 'Engine', pressed: false })).toBeEnabled();
    expect(screen.queryByRole('list', { name: 'Repairs you chose' })).toBeNull();
    expect(calls.some((c) => c.opId === 'provider.gated_decide')).toBe(false);

    fireEvent.click(within(list).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Suggestions waiting for you' })).toBeNull());
    expect(calls.find((c) => c.opId === 'provider.gated_decide')?.args).toMatchObject({
      path: { org_id: 'org-1', collection: 'capabilities', record_id: 'cap-ai' },
      body: { decision: 'approve' },
    });

    // The approved repair now counts as offered; going on writes its service category (what the resume and the
    // profile read), at the suggestion's level, and does not declare the approved capability again.
    expect(await screen.findByRole('list', { name: 'Repairs you chose' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls.find((c) => c.opId === 'provider.service_category_create')?.args.body).toEqual({
      taxonomy_node_id: 'sys-engine',
      experience_level: 'intermediate',
      visibility: 'public',
    });
    expect(calls.some((c) => c.opId === 'provider.capability_create')).toBe(false);
  });

  it('says that only reading is allowed when the plan or role refuses the answer (PP11)', async () => {
    renderStep(<ServicesStep orgId="org-1" data={data} onDone={vi.fn(async () => undefined)} />, {
      'taxonomy.snapshot': taxonomy,
      'provider.service_categories_list': () => ({ items: [], next_cursor: null }),
      'provider.capabilities_list': () => ({
        items: [{ id: 'cap-ai', service_system_node_id: 'sys-engine', source: 'ai_suggested', status: 'pending_provider_approval' }],
        next_cursor: null,
      }),
      'provider.gated_decide': () => {
        throw new ApiProblem(403, { code: 'ENTITLEMENT_REQUIRED' });
      },
    });
    const list = await screen.findByRole('list', { name: 'Suggestions waiting for you' });
    fireEvent.click(within(list).getByRole('button', { name: 'Approve' }));
    expect(await within(list).findByRole('alert')).toHaveTextContent(BUNDLED.en.web.insights.decide.readOnly);
  });

  it('declares a chosen repair and task without a source: the backend makes them self-declared (acceptance)', async () => {
    const onDone = vi.fn(async () => undefined);
    const calls = renderStep(<ServicesStep orgId="org-1" data={data} onDone={onDone} />, {
      'taxonomy.snapshot': taxonomy,
      'provider.service_categories_list': () => ({ items: [], next_cursor: null }),
      'provider.capabilities_list': () => ({ items: [], next_cursor: null }),
      'provider.service_category_create': (a) => ({ id: 'cat', status: 'active', ...(a.body as object) }),
      'provider.capability_create': (a) => ({ id: 'cap', status: 'active', source: 'self_declared', ...(a.body as object) }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Brakes' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add single jobs' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Brake pads' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const created = calls.filter((c) => c.opId === 'provider.capability_create').map((c) => c.args.body);
    expect(created).toEqual([
      { service_system_node_id: 'sys-brakes', experience_level: 'intermediate', public_visibility: true },
      {
        service_system_node_id: 'sys-brakes',
        service_task_node_id: 'task-pads',
        experience_level: 'intermediate',
        public_visibility: true,
      },
    ]);
    expect(calls.find((c) => c.opId === 'provider.service_category_create')?.args.body).toEqual({
      taxonomy_node_id: 'sys-brakes',
      experience_level: 'intermediate',
      visibility: 'public',
    });
  });

  it('asks for a repair before going on', async () => {
    const onDone = vi.fn();
    renderStep(<ServicesStep orgId="org-1" data={data} onDone={onDone} />, {
      'taxonomy.snapshot': taxonomy,
      'provider.service_categories_list': () => ({ items: [], next_cursor: null }),
      'provider.capabilities_list': () => ({ items: [], next_cursor: null }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('Choose at least one kind of repair.')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('step 4: brands (PP3b)', () => {
  it('saves only the chosen model of a brand as coverage; a pending vehicle suggestion stays apart', async () => {
    const onDone = vi.fn(async () => undefined);
    const calls = renderStep(<BrandsStep orgId="org-1" data={data} onDone={onDone} />, {
      'taxonomy.snapshot': taxonomy,
      'provider.coverage_list': () => ({
        items: [
          { id: 'cov-ai', brand_node_id: 'b-bmw', coverage_level: 'basic', source: 'ai_suggested', status: 'pending_provider_approval' },
        ],
        next_cursor: null,
      }),
      'provider.coverage_create': (a) => ({ created: (a.body as { items: unknown[] }).items, skipped: [] }),
    });
    const list = await screen.findByRole('list', { name: 'Suggestions waiting for you' });
    expect(within(list).getByText('BMW')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'BMW', pressed: false })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Kia' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Choose models' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Rio' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls.find((c) => c.opId === 'provider.coverage_create')?.args.body).toEqual({
      items: [{ brand_node_id: 'b-kia', model_node_id: 'm-rio', coverage_level: 'standard' }],
    });
  });

  it('shows a skipped row as a problem and stays on the step', async () => {
    const onDone = vi.fn();
    renderStep(<BrandsStep orgId="org-1" data={data} onDone={onDone} />, {
      'taxonomy.snapshot': taxonomy,
      'provider.coverage_list': () => ({ items: [], next_cursor: null }),
      'provider.coverage_create': () => ({ created: [], skipped: [{ index: 0, code: 'reference_not_found' }] }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Kia' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('Some choices were not saved. Check them and try again.')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });
});
