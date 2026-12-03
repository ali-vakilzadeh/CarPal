// Settings of a load run (BE-Integration-plan T1.11; README.md). Every run names its target explicitly: there is no
// default URL, so a script never reaches a server by accident. Never point it at a third party (TE-DQ-09).
export const PWA_URL = (__ENV.PWA_URL || '').replace(/\/+$/, '');
export const CONSOLE_URL = (__ENV.CONSOLE_URL || '').replace(/\/+$/, '');
export const LOCALE = __ENV.LOCALE || 'en';
export const CITY = __ENV.CITY || 'tehran';
export const PROFILE = __ENV.PROFILE || 'smoke';
export const OUT_DIR = __ENV.OUT_DIR || 'results';
/** Mail domain of throw-away sign-ups (S-02): must end in .test unless a catch-all mailbox domain is named. */
export const SIGNUP_DOMAIN = __ENV.SIGNUP_DOMAIN || 'load.carpal.test';

export function requirePwa() {
  if (!/^https?:\/\/[^/]+$/.test(PWA_URL))
    throw new Error('PWA_URL is required: the origin of the PWA under test, e.g. https://pwa.rehearsal.example (no path)');
  return PWA_URL;
}

export function requireConsole() {
  if (!/^https?:\/\/[^/]+$/.test(CONSOLE_URL)) throw new Error('CONSOLE_URL is required: the origin of the admin console under test');
  if (!__ENV.CONSOLE_COOKIE) throw new Error('CONSOLE_COOKIE is required: the Cookie header of a signed-in staff session (README.md)');
  return CONSOLE_URL;
}
