// The one module that touches browser storage (GD-12; lint-enforced elsewhere). It keeps only the id of the active
// business per user (PRV-GD-05): no API answer, no name, nothing personal. Storage may be blocked; then nothing is kept
// and the first business stays active.

const PREFIX = 'cp:web:provider:';

/**
 * Key of the active business of a user. Its own prefix: on localhost the PWA's Workshop (cp:provider:) shares the
 * storage of another port only in name, and in production the hosts differ.
 */
export const activeBusinessKey = (userId: string) => `${PREFIX}active:${userId}`;

/** True for the storage keys this module writes (a storage event from another tab with such a key is a switch). */
export const isActiveBusinessKey = (key: string) => key.startsWith(PREFIX);

export function readActiveBusiness(userId: string): string | null {
  try {
    return window.localStorage.getItem(activeBusinessKey(userId));
  } catch {
    return null;
  }
}

export function writeActiveBusiness(userId: string, orgId: string): void {
  try {
    window.localStorage.setItem(activeBusinessKey(userId), orgId);
  } catch {
    // storage blocked: the first business stays active
  }
}

/** At sign-out: forget the active business of every user of this browser. */
export function forgetActiveBusinesses(): void {
  try {
    const s = window.localStorage;
    for (const k of Object.keys(s)) if (isActiveBusinessKey(k)) s.removeItem(k);
  } catch {
    // ignore
  }
}
