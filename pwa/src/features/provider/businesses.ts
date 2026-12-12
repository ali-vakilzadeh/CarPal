'use client';
// The provider businesses of the signed-in user, for the consumer account menu as well as the Workshop. A module of
// its own (PW8.T5): the shell imports it and './model' directly, so consumer pages do not load the Workshop screens
// that the feature index also exports.
import { useMemo } from 'react';
import { useApiQuery } from '@/lib/api/query';
import { providerBusinesses } from './model';

/** The provider businesses of the signed-in user (null while unknown). Shares the memberships query of the shell. */
export function useProviderBusinesses(enabled = true) {
  const q = useApiQuery('me.memberships_list', { query: { status: 'active', limit: 50 } }, { staleTime: 5 * 60_000, enabled });
  const businesses = useMemo(() => (q.data ? providerBusinesses(q.data.items) : null), [q.data]);
  return { businesses, isPending: q.isPending, error: q.error, refetch: q.refetch };
}
