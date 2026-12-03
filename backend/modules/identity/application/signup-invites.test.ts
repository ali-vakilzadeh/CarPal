// T1.09: invite-only sign-up during the closed test editions (signup-invites.ts).
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { parseInvites, signupInvited } from './signup-invites.js';

const dir = mkdtempSync(join(tmpdir(), 'carpal-invites-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('signup invites (T1.09)', () => {
  it('parses one address per line, skipping blanks and # comments, normalized', () => {
    expect([...parseInvites('# testers\nSara@Example.COM \n\nreza@test.carpal.app # wave 1\r\n')]).toEqual([
      'sara@example.com',
      'reza@test.carpal.app',
    ]);
  });

  it('is open without a file', async () => {
    expect(await signupInvited(null, 'anyone@example.com')).toBe(true);
  });

  it('admits only invited addresses and reads the file again when it changes', async () => {
    const file = join(dir, 'invites.txt');
    writeFileSync(file, 'sara@example.com\n');
    expect(await signupInvited(file, 'SARA@example.com')).toBe(true);
    expect(await signupInvited(file, 'reza@example.com')).toBe(false);
    writeFileSync(file, 'sara@example.com\nreza@example.com\n');
    utimesSync(file, new Date(), new Date(Date.now() + 5_000));
    expect(await signupInvited(file, 'reza@example.com')).toBe(true);
  });

  it('closes sign-up for everyone when the file cannot be read, and says so once', async () => {
    const onError = vi.fn();
    const missing = join(dir, 'missing.txt');
    expect(await signupInvited(missing, 'sara@example.com', onError)).toBe(false);
    expect(await signupInvited(missing, 'sara@example.com', onError)).toBe(false);
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
