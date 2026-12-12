'use client';
// The business context of CarPal Workshop (PW1.T3): the provider businesses of the signed-in user from
// me.memberships_list and the active one. The active business is the one named in the address (?org=…, used by the
// account menu and notification links), else the one kept on this device (localStorage: an organization id only, no
// API answer, PRV-GD-05; owner answer PRV-OQ-12), else the first. Other tabs follow a switch (storage event). A
// sign-out forgets it. The server still checks every call (PRV-GD-03).
// Membership removed (PW8.T4): a 403 on a business call may mean the owner removed this user, so the memberships are
// read again (at most every 30 s); when the active business is gone from them, a notice names it and the next
// business (or the no-business state) takes over.
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useToast } from '@/components/shell/toast';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient } from '@/lib/api/query';
import { addLogoutStep, useSession } from '@/lib/api/session';
import { useT } from '@/lib/i18n/client';
import { useProviderBusinesses } from './businesses';
import { ACTIVE_KEY_PREFIX, activeKey, pickBusiness, type Business } from './model';

const EVENT = 'cp:provider-active';
const MEMBERSHIPS_RECHECK_MS = 30_000;

/** A query of a business (an organization in its path or query) or a provider operation that the server refused. */
export function refusedBusinessCall(queryKey: readonly unknown[], error: unknown): boolean {
  if (!(error instanceof ApiProblem) || error.status !== 403) return false;
  const op = queryKey[0];
  if (typeof op !== 'string' || op === 'me.memberships_list') return false;
  return op.startsWith('provider.') || /"(org_id|organization_id|orgId)"/.test(JSON.stringify(queryKey.slice(1)));
}

function readActive(userId: string): string | null {
  try {
    return localStorage.getItem(activeKey(userId));
  } catch {
    return null;
  }
}

function writeActive(userId: string, orgId: string): void {
  try {
    localStorage.setItem(activeKey(userId), orgId);
  } catch {
    // storage blocked: the first business stays active
  }
  window.dispatchEvent(new Event(EVENT));
}

/** This tab's switches (EVENT) and those of the other tabs of this device (storage). */
function subscribe(listener: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key.startsWith(ACTIVE_KEY_PREFIX)) listener();
  };
  window.addEventListener(EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}

export { useProviderBusinesses };

export interface WorkshopContextValue {
  /** null while loading or after an error. */
  businesses: Business[] | null;
  active: Business | null;
  error: ApiProblem | null;
  retry: () => void;
  select: (orgId: string) => void;
}

const WorkshopContext = createContext<WorkshopContextValue | null>(null);

export function WorkshopProvider({ children }: { children: ReactNode }) {
  const session = useSession();
  const userId = session.data?.signed_in ? (session.data.user?.id ?? null) : null;
  const search = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const requested = search.get('org');
  const { businesses, error, refetch } = useProviderBusinesses(userId !== null);
  const api = useApiClient();

  // A sign-up that returned straight into the Workshop skipped W-ONB-01, which records the choices made at sign-up
  // (DI-30): record them here. Loaded after render, so the onboarding code stays out of the Workshop's route chunks
  // (PRV-GD-04); nothing is sent unless choices were stored at sign-up.
  useEffect(() => {
    if (!userId) return;
    import('@/features/onboarding')
      .then((m) => m.applySignupChoices(api))
      .catch((err: unknown) => console.warn('sign-up choices not applied', err));
  }, [userId, api]);
  const stored = useSyncExternalStore(
    subscribe,
    () => (userId ? readActive(userId) : null),
    () => null,
  );
  const active = businesses ? pickBusiness(businesses, requested, stored) : null;

  const queryClient = useQueryClient();
  const toast = useToast();
  const t = useT();
  const lastRecheck = useRef(0);
  useEffect(() => {
    if (!userId) return;
    return queryClient.getQueryCache().subscribe((e) => {
      if (e.type !== 'updated' || e.action.type !== 'error' || !refusedBusinessCall(e.query.queryKey, e.action.error)) return;
      const now = Date.now();
      if (now - lastRecheck.current < MEMBERSHIPS_RECHECK_MS) return;
      lastRecheck.current = now;
      void queryClient.invalidateQueries({ queryKey: ['me.memberships_list'] });
    });
  }, [userId, queryClient]);

  // The business that was active before the memberships changed: gone from them → "You are no longer a member".
  const previous = useRef<Business | null>(null);
  useEffect(() => {
    if (!businesses) return;
    const p = previous.current;
    if (p && !businesses.some((b) => b.orgId === p.orgId)) toast(t('provider.gate.removed', { name: p.name }), { durationMs: 8_000 });
    previous.current = active;
  }, [businesses, active, toast, t]);

  // Keep the business a link asked for, so the other pages of the Workshop stay on it; then take ?org= out of the
  // address, so a later switch in the top bar is not overruled by it.
  useEffect(() => {
    if (!userId || !active) return;
    if (active.orgId !== stored) writeActive(userId, active.orgId);
    if (requested !== null) {
      const rest = new URLSearchParams(search.toString());
      rest.delete('org');
      const q = rest.toString();
      router.replace(`${pathname}${q ? `?${q}` : ''}`);
    }
  }, [userId, active, stored, requested, search, pathname, router]);

  const select = useCallback((orgId: string) => userId && writeActive(userId, orgId), [userId]);
  const retry = useCallback(() => void refetch(), [refetch]);
  const value = useMemo<WorkshopContextValue>(
    () => ({ businesses, active, error: businesses ? null : error, retry, select: (id) => void select(id) }),
    [businesses, active, error, retry, select],
  );
  return <WorkshopContext.Provider value={value}>{children}</WorkshopContext.Provider>;
}

export function useWorkshop(): WorkshopContextValue {
  const v = useContext(WorkshopContext);
  if (!v) throw new Error('useWorkshop outside <WorkshopProvider>');
  return v;
}

/** The active business; only inside the gate, where one exists. */
export function useActiveBusiness(): Business {
  const { active } = useWorkshop();
  if (!active) throw new Error('useActiveBusiness outside <WorkshopGate>');
  return active;
}

/** A sign-out forgets the active business of every user of this device. */
if (typeof window !== 'undefined')
  addLogoutStep('after', async () => {
    try {
      for (const k of Object.keys(localStorage)) if (k.startsWith(ACTIVE_KEY_PREFIX)) localStorage.removeItem(k);
    } catch {
      // ignore
    }
    window.dispatchEvent(new Event(EVENT));
  });
