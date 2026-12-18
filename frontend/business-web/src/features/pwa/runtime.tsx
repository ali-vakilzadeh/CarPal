'use client';
// The installable-app runtime of the portal (provider plan PP13.T1-T3), mounted once by the provider shell for a
// signed-in person:
//   - registers /sw.js in production builds on a secure origin (next dev keeps the network to itself: HMR, fresh
//     chunks); a new worker takes over at once, since it keeps only hashed build files;
//   - the sign-out step: this browser's push token is revoked while the session still exists;
//   - a push subscription of another account (an account switch on this computer) is dropped here.
// Also the shared hooks: useOnline (the shell's offline banner) and usePush (Settings › Notifications).
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useApiClient } from '@/lib/api/query';
import { addLogoutStep } from '@/lib/api/session';
import { useLocale } from '@/lib/i18n/client';
import { isPushRecordKey } from '@/lib/prefs';
import packageJson from '../../../package.json';
import {
  browserPushEnv,
  pushStatusOf,
  pushSupported,
  subscribePush,
  unsubscribePush,
  type PushStatus,
  type SubscribeOutcome,
} from './push';

export const APP_VERSION = packageJson.version;

// ---- online state ----

function subscribeOnline(l: () => void): () => void {
  window.addEventListener('online', l);
  window.addEventListener('offline', l);
  return () => {
    window.removeEventListener('online', l);
    window.removeEventListener('offline', l);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

// ---- web push state ----

const PUSH_EVENT = 'cpw:push-changed';

function subscribePushChanges(l: () => void): () => void {
  const onStorage = (e: StorageEvent) => (isPushRecordKey(e.key) || e.key === null) && l();
  window.addEventListener(PUSH_EVENT, l);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(PUSH_EVENT, l);
    window.removeEventListener('storage', onStorage);
  };
}

function notifyPushChanged(): void {
  window.dispatchEvent(new Event(PUSH_EVENT));
}

/** This computer's push state for the signed-in person, and the switch (only ever called from a click). */
export function usePush(o: { userId: string | null; vapidKey: string | null }) {
  const api = useApiClient();
  const locale = useLocale();
  const { userId, vapidKey } = o;
  const status = useSyncExternalStore(
    subscribePushChanges,
    () => {
      const supported = pushSupported(vapidKey);
      return pushStatusOf({
        supported,
        permission: supported ? Notification.permission : null,
        record: supported ? browserPushEnv(APP_VERSION).read() : null,
        userId,
      });
    },
    (): PushStatus => 'unsupported',
  );
  const [outcome, setOutcome] = useState<SubscribeOutcome | null>(null);
  const [busy, setBusy] = useState(false);

  const turnOn = async (fresh = false): Promise<SubscribeOutcome | null> => {
    if (!userId || !vapidKey) return null;
    setBusy(true);
    setOutcome(null);
    try {
      const result = await subscribePush(api, browserPushEnv(APP_VERSION), { userId, vapidKey, locale, fresh });
      setOutcome(result);
      return result;
    } finally {
      setBusy(false);
      notifyPushChanged();
    }
  };

  const turnOff = async () => {
    setBusy(true);
    setOutcome(null);
    try {
      // A failed revoke still turns push off here (unsubscribePush drops the subscription); the backend drops the dead
      // endpoint at its next push, so there is nothing for the person to retry.
      await unsubscribePush(api, browserPushEnv(APP_VERSION)).catch(() => undefined);
    } finally {
      setBusy(false);
      notifyPushChanged();
    }
  };

  return { status, outcome, busy, turnOn, turnOff };
}

// ---- the service worker ----

interface ScriptUrlPolicy {
  createScriptURL(url: string): unknown;
}
let swPolicy: ScriptUrlPolicy | null | undefined;

/**
 * The worker's script URL under Trusted Types (the page CSP requires them): a policy named 'carpal-sw' (admitted by
 * the CSP, src/server/security-headers.ts) that returns exactly '/sw.js' and refuses anything else.
 */
export function workerScriptUrl(): string {
  if (swPolicy === undefined) {
    const tt = (
      window as unknown as { trustedTypes?: { createPolicy(n: string, r: { createScriptURL(u: string): string }): ScriptUrlPolicy } }
    ).trustedTypes;
    swPolicy =
      tt?.createPolicy('carpal-sw', {
        createScriptURL: (u) => {
          if (u === '/sw.js') return u;
          throw new TypeError('script URL refused');
        },
      }) ?? null;
  }
  return (swPolicy ? swPolicy.createScriptURL('/sw.js') : '/sw.js') as string;
}

export function swEnabled(): boolean {
  return process.env.NODE_ENV === 'production' && typeof window !== 'undefined' && 'serviceWorker' in navigator && window.isSecureContext;
}

export function PwaRuntime({ userId }: { userId: string }) {
  const api = useApiClient();

  useEffect(() => {
    if (!swEnabled()) return;
    // The Trusted Types policy is made here; if the page's CSP refuses it, the portal works on without a worker.
    let url: string;
    try {
      url = workerScriptUrl();
    } catch {
      return;
    }
    void navigator.serviceWorker.register(url, { scope: '/', updateViaCache: 'none' }).catch(() => undefined);
  }, []);

  // A push subscription of another account does not stay on this computer.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const env = browserPushEnv(APP_VERSION);
    const record = env.read();
    if (record && record.userId !== userId)
      void unsubscribePush(null, env)
        .catch(() => undefined)
        .finally(notifyPushChanged);
  }, [userId]);

  // Sign-out: revoke this browser's token while the session still exists.
  useEffect(
    () =>
      addLogoutStep('before', async () => {
        const env = browserPushEnv(APP_VERSION);
        if (env.read()) await unsubscribePush(api, env);
        notifyPushChanged();
      }),
    [api],
  );

  return null;
}
