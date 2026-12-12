// What the hosted sign-in keeps in this browser:
// - "Keep me signed in" off → cp_keep=0 for the BFF callback (a browser-session cookie, P4.T2);
// - the last sign-in method, remembered per device (Docs/21 S-AUTH-02; kept by src/lib/prefs.ts);
// (copied from the PWA without its sign-up draft and choices: accounts are created in the PWA, PP1b.)
// Every access is wrapped: storage may be unavailable (private windows, blocked site data).

export const KEEP_COOKIE = 'cp_keep';

export function setKeepSignedIn(keep: boolean): void {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = keep
    ? `${KEEP_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`
    : `${KEEP_COOKIE}=0; Path=/; Max-Age=1800; SameSite=Lax${secure}`;
}

// The last method lives in src/lib/prefs.ts, the one module allowed to use browser storage (GD-12).
export { readSigninMethod as lastMethod, writeSigninMethod as rememberMethod, type SigninMethod } from '@/lib/prefs';
