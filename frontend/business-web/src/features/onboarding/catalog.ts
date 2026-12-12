'use client';
// The provider's own catalog lists in full for steps 3 and 4 (PP3b): service categories, capabilities and coverage
// of every status, read page by page (the list operations take at most 50 a page). The query key starts with the
// operation id, so invalidating that id (catalogChanged) also refreshes the wizard's own active-only reads.
import type { Capability, Coverage, ServiceCategory } from '@carpal/api-contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useApiClient } from '@/lib/api/query';

const PAGE = 50;
const MAX_PAGES = 40;

type CatalogOp = 'provider.service_categories_list' | 'provider.capabilities_list' | 'provider.coverage_list';
type RowOf<Op extends CatalogOp> = Op extends 'provider.service_categories_list'
  ? ServiceCategory
  : Op extends 'provider.capabilities_list'
    ? Capability
    : Coverage;

/** Every row of one catalog list of the business (all statuses). */
export function useCatalog<Op extends CatalogOp>(op: Op, orgId: string) {
  const api = useApiClient();
  return useQuery<RowOf<Op>[]>({
    queryKey: [op, { org_id: orgId }, 'all'],
    queryFn: async ({ signal }) => {
      const out: RowOf<Op>[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < MAX_PAGES; i++) {
        // The three operations share path and paging; the response rows differ only in type.
        const page = (await api.api(op as 'provider.coverage_list', {
          path: { org_id: orgId },
          query: { limit: PAGE, ...(cursor ? { cursor } : {}) },
          signal,
        })) as unknown as { items: RowOf<Op>[]; next_cursor?: string | null };
        out.push(...page.items);
        if (!page.next_cursor) break;
        cursor = page.next_cursor;
      }
      return out;
    },
  });
}

/** Refresh every read of the catalog lists (this step's, the wizard's resume reads). */
export function useCatalogChanged() {
  const queryClient = useQueryClient();
  return async (...ops: CatalogOp[]) => {
    await Promise.all(ops.map((op) => queryClient.invalidateQueries({ queryKey: [op] })));
  };
}
