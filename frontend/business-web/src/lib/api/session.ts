'use client';
// Copied from pwa/src/lib/api/session.ts (provider plan PP2b): the shared BFF (@carpal/bff) serves the same /bff/session view.
// The BFF session from the browser (P2.T7): who is signed in (never tokens), sign-in / step-up / sign-out, and the
// pending-intent store of GD-06 (save a gated action before the hosted sign-in, replay it once after).
import { goTo } from '@/lib/browser';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { resetSharedCsrfSource, sharedCsrfSource } from './browser';
import { buildLoginUrl, type LoginUrlOptions } from './login-url';

export interface SessionView {
  signed_in: boolean;
  user: { id: string; display_name: string; acr: 'aal1' | 'aal2' | 'aal3'; auth_time: number } | null;
  locale: string | null;
  pending_intents: { id: string; type: string; target: string | null; return_to: string }[];
}

export interface PendingIntent<Draft = unknown> {
  id: string;
  type: string;
  target: string | null;
  return_to: string;
  draft: Draft | null;
}

export const SESSION_QUERY_KEY = ['bff', 'session'] as const;

export async function fetchSession(doFetch: typeof fetch = (i, init) => fetch(i, init)): Promise<SessionView> {
  const res = await doFetch('/bff/session', { credentials: 'same-origin', headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`session: ${res.status}`);
  return (await res.json()) as SessionView;
}

export function useSession() {
  return useQuery({ queryKey: SESSION_QUERY_KEY, queryFn: () => fetchSession(), staleTime: 60_000 });
}

/** The current page (path, query, fragment) — the default place to come back to after sign-in. */
export function currentPath(): string {
  return typeof location === 'undefined' ? '/' : `${location.pathname}${location.search}${location.hash}`;
}

/**
 * /bff/login URL back to `returnTo` (default: this page; login-url.ts); `stepUp`
 * re-authenticates at aal2/aal3 (prompt=login, BA-11); `screen: 'signup'` opens the hosted sign-in on account
 * creation; `intent` names the saved gated action; `switchAccount` forces an account choice.
 */
export function loginUrl(o: Partial<LoginUrlOptions> = {}): string {
  return buildLoginUrl({ ...o, returnTo: o.returnTo ?? currentPath() });
}

async function post(path: string, body?: unknown, doFetch: typeof fetch = (i, init) => fetch(i, init)): Promise<Response> {
  return doFetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', accept: 'application/json', 'x-csrf-token': await sharedCsrfSource().get() },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

/** Saves a gated action in the pre-session (≤ 8 KiB, 30 min); returns its id. `label` is the hosted sign-in's context line. */
export async function saveIntent(intent: {
  type: string;
  target?: string;
  returnTo?: string;
  draft?: unknown;
  label?: string;
}): Promise<string> {
  const res = await post('/bff/intents', {
    type: intent.type,
    target: intent.target,
    return_to: intent.returnTo ?? currentPath(),
    draft: intent.draft,
    label: intent.label?.slice(0, 160),
  });
  if (!res.ok) throw new Error(`intent: ${res.status}`);
  return ((await res.json()) as { intent_id: string }).intent_id;
}

/** Takes a saved intent once (null when it expired or was already replayed). */
export async function consumeIntent<Draft = unknown>(id: string): Promise<PendingIntent<Draft> | null> {
  const res = await post(`/bff/intents/${encodeURIComponent(id)}/consume`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`intent: ${res.status}`);
  return (await res.json()) as PendingIntent<Draft>;
}

type LogoutStep = () => Promise<void>;
const logoutSteps = { before: new Set<LogoutStep>(), after: new Set<LogoutStep>() };

/**
 * Work that belongs to signing out (P12): `before` runs while the session still exists (revoke this browser's push
 * token, BA-18), `after` once it is gone (remove the private offline copies). Returns the unregister function.
 * Each step gets 5 s and its failure never blocks the sign-out.
 */
export function addLogoutStep(when: 'before' | 'after', step: LogoutStep): () => void {
  logoutSteps[when].add(step);
  return () => logoutSteps[when].delete(step);
}

export async function runLogoutSteps(when: 'before' | 'after'): Promise<void> {
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, 5_000));
  await Promise.all([...logoutSteps[when]].map((step) => Promise.race([step().catch(() => undefined), timeout])));
}

/**
 * Signs out (revokes the refresh token in the BFF) and refreshes the session view. With `thenGo` the page is left
 * instead: refreshing the view first would send a signed-in-only page to the sign-in screen.
 */
export function useLogout() {
  const queryClient = useQueryClient();
  return async (o: { thenGo?: string } = {}) => {
    await runLogoutSteps('before');
    await post('/bff/logout');
    resetSharedCsrfSource();
    await runLogoutSteps('after');
    if (o.thenGo) goTo(o.thenGo);
    else await queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
  };
}
