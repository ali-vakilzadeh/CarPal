// Test harness of the provider pages (PP12): a page inside the providers of the shell, with a fake API client that
// answers from `handlers`. Used by tests only; no page imports it.
import type { OperationId } from '@carpal/api-contracts';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { ApiClient } from '@/lib/api/client';
import { EtagCache } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';
import { ApiProvider } from '@/lib/api/query';
import { OperationGate } from '@/lib/api/retry';
import { FormatProvider } from '@/lib/format/client';
import { I18nProvider } from '@/lib/i18n/client';
import { BUNDLED, NAMESPACES, pickNamespaces } from '@/lib/i18n/dictionary';
import { StaticProviderContext } from './context';
import { fixtureBusinesses, fixtureContext } from './fixtures';
import type { ProviderRole } from './model';

export type Args = { path?: Record<string, string>; query?: Record<string, unknown>; body?: unknown; ifMatch?: string };
export type Handlers = Partial<Record<OperationId, (args: Args) => unknown>>;
export interface Call {
  opId: string;
  args: Args;
}

export const pageOf = <T,>(items: T[], next_cursor: string | null = null) => ({ items, next_cursor });

/** A handler that answers with a problem. */
export const refuse =
  (status: number, code: string, body: Record<string, unknown> = {}) =>
  (): never => {
    throw new ApiProblem(status, { code, ...body });
  };

export const callsOf = (calls: readonly Call[], op: OperationId) => calls.filter((c) => c.opId === op);

/** Renders a page as `role` in the first fixture business; returns the API calls it makes. */
export function renderPortal(ui: ReactNode, { handlers = {}, role = 'provider_owner' }: { handlers?: Handlers; role?: ProviderRole } = {}) {
  const calls: Call[] = [];
  const api = async (opId: string, args: Args = {}) => {
    calls.push({ opId, args });
    const h = handlers[opId as OperationId];
    if (!h) throw new ApiProblem(501, { code: 'NOT_IMPLEMENTED' });
    return h(args);
  };
  const client = {
    api,
    call: async (opId: string, args: Args) => ({ data: await api(opId, args), status: 200, etag: null }),
    etags: new EtagCache(),
    gate: new OperationGate(),
  } as unknown as ApiClient;
  render(
    <I18nProvider locale="en" resources={pickNamespaces(BUNDLED.en, NAMESPACES)}>
      <FormatProvider timeZone="UTC" distanceUnit="km">
        <ApiProvider client={client}>
          <StaticProviderContext value={fixtureContext(fixtureBusinesses(role))}>{ui}</StaticProviderContext>
        </ApiProvider>
      </FormatProvider>
    </I18nProvider>,
  );
  return calls;
}
