// Invite-only sign-up for the closed test editions (BE-Integration-plan T1.09, TE-DQ-02 default a). The invited
// addresses are a server-held file (CARPAL_SIGNUP_INVITE_FILE, e.g. /carpal/config/signup-invites.txt): one address
// per line, blank lines and # comments ignored, compared after normalizeEmail. The file is read again when its
// modification time changes, so the owner adds testers without a restart. A file that cannot be read invites nobody
// (closed, not open), and the error is logged once per change.
import { readFile, stat } from 'node:fs/promises';
import { normalizeEmail } from '../infrastructure/accounts.js';

let cache: { file: string; mtimeMs: number; emails: ReadonlySet<string> } | null = null;

export function parseInvites(text: string): ReadonlySet<string> {
  const out = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const v = line.replace(/#.*$/, '').trim();
    if (v) out.add(normalizeEmail(v));
  }
  return out;
}

/** True when sign-up is open (no file) or the address is invited. */
export async function signupInvited(file: string | null, email: string, onError: (err: unknown) => void = () => {}): Promise<boolean> {
  if (!file) return true;
  try {
    const { mtimeMs } = await stat(file);
    if (!cache || cache.file !== file || cache.mtimeMs !== mtimeMs)
      cache = { file, mtimeMs, emails: parseInvites(await readFile(file, 'utf8')) };
    return cache.emails.has(normalizeEmail(email));
  } catch (err) {
    if (cache?.file !== file || cache.mtimeMs !== -1) onError(err);
    cache = { file, mtimeMs: -1, emails: new Set() };
    return false;
  }
}
