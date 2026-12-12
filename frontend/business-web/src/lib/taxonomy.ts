'use client';
// Taxonomy in the browser (provider plan PP4.T1: the service of an onboarding photo job; adapted from
// pwa/src/lib/config/taxonomy.ts). taxonomy.snapshot through the BFF, held in the TanStack cache for the tab: this app
// reads no config.client, so the cache keys on the language only and a catalogue change shows after a reload.
import type { TaxonomyNode, TaxonomyType } from '@carpal/api-contracts';
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from '@/lib/api/query';
import { useLocale } from '@/lib/i18n/client';

const PAGE_LIMIT = 100;
const MAX_PAGES = 50;

/** Picker order: sort_order, then name. */
export function sortNodes(nodes: readonly TaxonomyNode[]): TaxonomyNode[] {
  return [...nodes].sort((a, b) => a.sort_order - b.sort_order || a.name.text.localeCompare(b.name.text));
}

/** Every active node of a type (under a parent), sorted for pickers. Disabled until `enabled`. */
export function useTaxonomyNodes(type: TaxonomyType, parentId?: string | null, enabled = true) {
  const api = useApiClient();
  const locale = useLocale();
  return useQuery<TaxonomyNode[]>({
    queryKey: ['taxonomy', locale, type, parentId ?? null],
    enabled,
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    queryFn: async ({ signal }) => {
      const out: TaxonomyNode[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < MAX_PAGES; i++) {
        const page = await api.api('taxonomy.snapshot', {
          query: { type, limit: PAGE_LIMIT, ...(parentId ? { parent_id: parentId } : {}), ...(cursor ? { cursor } : {}) },
          signal,
        });
        out.push(...page.items);
        if (!page.next_cursor) break;
        cursor = page.next_cursor;
      }
      return sortNodes(out.filter((n) => n.status === 'active'));
    },
  });
}
