// The one module that touches browser storage (GD-12; lint-enforced elsewhere). It keeps only the id of the active
// business per user (PRV-GD-05), the last sign-in method of this device ('code' or 'password', S-AUTH-02, PP1b) and
// this browser's web push token (user id, token id, endpoint; PP13.T2), so a sign-out can revoke it, and the time of
// the last sign-out (PP13.T3, so the other tabs leave too): no API answer,
// no name, nothing personal. Storage may be blocked; then nothing is kept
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

const SIGNIN_METHOD_KEY = 'cp:signin-method';
export type SigninMethod = 'code' | 'password';

/** The sign-in method last used on this device (the hosted sign-in offers it first). */
export function readSigninMethod(): SigninMethod | null {
  try {
    const v = window.localStorage.getItem(SIGNIN_METHOD_KEY);
    return v === 'code' || v === 'password' ? v : null;
  } catch {
    return null;
  }
}

export function writeSigninMethod(method: SigninMethod): void {
  try {
    window.localStorage.setItem(SIGNIN_METHOD_KEY, method);
  } catch {
    // not remembered
  }
}

const PUSH_KEY = 'cp:web:push';

/** Raw text of this browser's web push record (features/pwa/push.ts parses it). */
export function readPushRecordText(): string | null {
  try {
    return window.localStorage.getItem(PUSH_KEY);
  } catch {
    return null;
  }
}

export function writePushRecordText(text: string | null): void {
  try {
    if (text === null) window.localStorage.removeItem(PUSH_KEY);
    else window.localStorage.setItem(PUSH_KEY, text);
  } catch {
    // not kept: a sign-out cannot revoke the token, which the backend drops when the endpoint fails
  }
}

/** The storage key of the push record, for the storage event of another tab. */
export const isPushRecordKey = (key: string | null) => key === PUSH_KEY;

const SIGNED_OUT_KEY = 'cp:web:signed-out';

/** At sign-out: the time of it, so the other tabs of this browser (their storage event) leave instead of holding. */
export function writeSignedOutMark(): void {
  try {
    window.localStorage.setItem(SIGNED_OUT_KEY, String(Date.now()));
  } catch {
    // not kept: another tab shows its session-ended notice until HOLD_MS
  }
}

/** The storage key of the sign-out mark, for the storage event of another tab. */
export const isSignedOutMarkKey = (key: string | null) => key === SIGNED_OUT_KEY;
