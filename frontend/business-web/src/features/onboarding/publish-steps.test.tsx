/**
 * Steps 7 and 8 (PP4b): the licence upload never blocks the way to publish, and a refused
 * publish names what is missing with a way to the step that fixes it.
 */
import type { OperationId } from '@carpal/api-contracts';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '@/lib/api/client';
import { EtagCache } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';
import { ApiProvider } from '@/lib/api/query';
import { OperationGate } from '@/lib/api/retry';
import { FormatProvider } from '@/lib/format/client';
import { I18nProvider } from '@/lib/i18n/client';
import { BUNDLED, NAMESPACES, pickNamespaces } from '@/lib/i18n/dictionary';
import type { SetupData } from './onboarding';
import PreviewStep from './preview-step';
import VerificationStep from './verification-step';

vi.mock('next/navigation', () => ({
  usePathname: () => '/en/provider/start',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

type Args = Record<string, unknown> & { path?: Record<string, string>; query?: Record<string, string>; body?: unknown };
type Handlers = Partial<Record<OperationId, (args: Args) => unknown>>;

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

const ORG = 'org-1';
const data = {} as SetupData;
const empty = () => ({ items: [], next_cursor: null });

const profile = (public_status: 'draft' | 'published') => () => ({
  public_status,
  profile_completeness: 40,
  completeness_gaps: ['portfolio_items', 'hours_set'],
  provider_type: 'independent_mechanic',
});

const previewHandlers = (status: 'draft' | 'published', publish: Handlers['provider.publish']): Handlers => ({
  'provider.profile_get': profile(status),
  'org.get': () => ({ id: ORG, name: 'Ali Garage', verification_status: 'unverified', slug: null }),
  'provider.service_categories_list': empty,
  'provider.coverage_list': empty,
  'provider.capabilities_list': empty,
  'taxonomy.snapshot': empty,
  'ai.suggestions_list': empty,
  'provider.publish': publish,
});

describe('step 8: preview and publish (PP4b)', () => {
  it('names what blocks a publish and leads to the step that fixes it', async () => {
    const onGoTo = vi.fn();
    const onFinish = vi.fn(async () => {});
    renderStep(
      <PreviewStep orgId={ORG} data={data} onDone={vi.fn()} onGoTo={onGoTo} onFinish={onFinish} />,
      previewHandlers('draft', () => {
        throw new ApiProblem(409, {
          code: 'PUBLISH_REQUIREMENTS_UNMET',
          requirements: ['supported_brand', 'organization_active'],
        });
      }),
    );
    expect(await screen.findByTestId('gaps')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Publish my business' }));
    const unmet = await screen.findByTestId('unmet');
    expect(within(unmet).getByText('Choose at least one car brand.')).toBeInTheDocument();
    expect(within(unmet).getByText('The business is not active. Contact CarPal support.')).toBeInTheDocument();
    fireEvent.click(within(unmet).getByRole('button', { name: 'Go to Brands' }));
    expect(onGoTo).toHaveBeenCalledWith('brands');
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('publishes, then finishes the set-up; completeness gaps never block it', async () => {
    const onFinish = vi.fn(async () => {});
    const calls = renderStep(
      <PreviewStep orgId={ORG} data={data} onDone={vi.fn()} onGoTo={vi.fn()} onFinish={onFinish} />,
      previewHandlers('draft', () => ({})),
    );
    expect(await screen.findByTestId('gaps')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Publish my business' }));
    await waitFor(() => expect(onFinish).toHaveBeenCalled());
    expect(calls.filter((c) => c.opId === 'provider.publish')).toHaveLength(1);
  });

  it('does not publish again a profile that is already live', async () => {
    const onFinish = vi.fn(async () => {});
    const calls = renderStep(
      <PreviewStep orgId={ORG} data={data} onDone={vi.fn()} onGoTo={vi.fn()} onFinish={onFinish} />,
      previewHandlers('published', () => ({})),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Finish set-up' }));
    await waitFor(() => expect(onFinish).toHaveBeenCalled());
    expect(calls.some((c) => c.opId === 'provider.publish')).toBe(false);
  });
});

describe('step 7: licence (PP4b)', () => {
  it('goes on without a licence and sends nothing (acceptance: publish works without a licence upload)', async () => {
    const onDone = vi.fn(async () => {});
    const calls = renderStep(<VerificationStep orgId={ORG} data={data} onDone={onDone} />, {
      'org.verifications_list': empty,
    });
    expect(await screen.findByTestId(`dropzone-verification:${ORG}`)).toBeInTheDocument();
    const next = await screen.findByRole('button', { name: 'Save and continue' });
    fireEvent.click(next);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls.some((c) => c.opId === 'org.verification_submit')).toBe(false);
  });

  it('shows a licence that waits for a check instead of asking again', async () => {
    renderStep(<VerificationStep orgId={ORG} data={data} onDone={vi.fn()} />, {
      'org.verifications_list': () => ({
        items: [{ id: 'v1', verification_type: 'business_identity', status: 'pending', created_at: '2026-12-12T10:00:00Z' }],
        next_cursor: null,
      }),
    });
    expect(await screen.findByText('Your licence is being checked')).toBeInTheDocument();
    expect(screen.queryByTestId(`dropzone-verification:${ORG}`)).toBeNull();
  });
});
