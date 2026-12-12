'use client';
// The business context of the provider Web UI (provider plan PP2b.T2/T4; adapted from
// pwa/src/features/provider/context.tsx): the provider businesses of the signed-in user from me.memberships_list and
// the active one. The active business is the one named in the address (?org=…, as the Workshop's "Open in Web UI"
// links and notification links build it), else the one kept in this browser (localStorage: an organization id only,
// PRV-GD-05), else the first. Other tabs follow a switch (storage event); a sign-out forgets it. The server still
// checks every call (PRV-GD-03): a 403 on a business call may mean the owner removed this user, so the memberships
// are read again (at most every 30 s) and the next business takes over when the active one is gone.
import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { ApiProblem } from '@/lib/api/problem';
import { useApiQuery } from '@/lib/api/query';
import { addLogoutStep } from '@/lib/api/session';
import { forgetActiveBusinesses, isActiveBusinessKey, readActiveBusiness, writeActiveBusiness } from '@/lib/prefs';
import { pickBusiness, providerBusinesses, type Business } from './model';

const EVENT = 'cp:web:provider-active';
const MEMBERSHIPS_RECHECK_MS = 30_000;

/** A query of a business (an organization in its path or query) or a provider operation that the server refused. */
export function refusedBusinessCall(queryKey: readonly unknown[], error: unknown): boolean {
  if (!(error instanceof ApiProblem) || error.status !== 403) return false;
  const op = queryKey[0];
  if (typeof op !== 'string' || op === 'me.memberships_list') return false;
  return op.startsWith('provider.') || /"(org_id|organization_id|orgId)"/.test(JSON.stringify(queryKey.slice(1)));
}

const readActive = (userId: string) => readActiveBusiness(userId);

function writeActive(userId: string, orgId: string): void {
  writeActiveBusiness(userId, orgId);
  window.dispatchEvent(new Event(EVENT));
}

/** This tab's switches (EVENT) and those of the other tabs of this browser (storage). */
function subscribe(listener: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || isActiveBusinessKey(e.key)) listener();
  };
  window.addEventListener(EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** The provider businesses of the signed-in user (null while unknown). */
export function useProviderBusinesses(enabled = true) {
  const q = useApiQuery('me.memberships_list', { query: { status: 'active', limit: 50 } }, { staleTime: 5 * 60_000, enabled });
  const businesses = useMemo(() => (q.data ? providerBusinesses(q.data.items) : null), [q.data]);
  return { businesses, error: q.error, refetch: q.refetch };
}

export interface ProviderContextValue {
  /** null while loading or after an error. */
  businesses: Business[] | null;
  active: Business | null;
  error: ApiProblem | null;
  retry: () => void;
  select: (orgId: string) => void;
}

const ProviderContext = createContext<ProviderContextValue | null>(null);

/** Fixed context for the shell's tests and the dev-only fixture page (no API calls). */
export function StaticProviderContext({ value, children }: { value: ProviderContextValue; children: ReactNode }) {
  return <ProviderContext.Provider value={value}>{children}</ProviderContext.Provider>;
}

export function ProviderContextProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const requested = search.get('org');
  const { businesses, error, refetch } = useProviderBusinesses();
  const stored = useSyncExternalStore(subscribe, () => readActive(userId), () => null);
  const active = businesses ? pickBusiness(businesses, requested, stored) : null;

  const queryClient = useQueryClient();
  const lastRecheck = useRef(0);
  useEffect(
    () =>
      queryClient.getQueryCache().subscribe((e) => {
        if (e.type !== 'updated' || e.action.type !== 'error' || !refusedBusinessCall(e.query.queryKey, e.action.error)) return;
        const now = Date.now();
        if (now - lastRecheck.current < MEMBERSHIPS_RECHECK_MS) return;
        lastRecheck.current = now;
        void queryClient.invalidateQueries({ queryKey: ['me.memberships_list'] });
      }),
    [queryClient],
  );

  // Keep the business a link asked for, so the other pages stay on it; then take ?org= out of the address, so a
  // later switch in the navigation is not overruled by it.
  useEffect(() => {
    if (!active) return;
    if (active.orgId !== stored) writeActive(userId, active.orgId);
    if (requested !== null) {
      const rest = new URLSearchParams(search.toString());
      rest.delete('org');
      const q = rest.toString();
      router.replace(`${pathname}${q ? `?${q}` : ''}`);
    }
  }, [userId, active, stored, requested, search, pathname, router]);

  const select = useCallback((orgId: string) => writeActive(userId, orgId), [userId]);
  const retry = useCallback(() => void refetch(), [refetch]);
  const value = useMemo<ProviderContextValue>(
    () => ({ businesses, active, error: businesses ? null : error, retry, select }),
    [businesses, active, error, retry, select],
  );
  return <ProviderContext.Provider value={value}>{children}</ProviderContext.Provider>;
}

export function useProviderContext(): ProviderContextValue {
  const v = useContext(ProviderContext);
  if (!v) throw new Error('useProviderContext outside the provider shell');
  return v;
}

/** The active business; only inside the shell's gate, where one exists. */
export function useActiveBusiness(): Business {
  const { active } = useProviderContext();
  if (!active) throw new Error('useActiveBusiness outside the provider shell');
  return active;
}

/** A sign-out forgets the active business of every user of this browser. */
if (typeof window !== 'undefined')
  addLogoutStep('after', async () => {
    forgetActiveBusinesses();
    window.dispatchEvent(new Event(EVENT));
  });
