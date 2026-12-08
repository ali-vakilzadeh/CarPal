import { describe, expect, it } from 'vitest';
import { TRUSTED_TYPES_BOOT_SCRIPT } from './theme';
import { installTrustedTypesDefaultPolicy } from './trusted-types';

type Rules = { createScriptURL: (u: string) => string; createHTML: (h: string) => string };
const location = { href: 'https://pwa.carpals.ir/fa', origin: 'https://pwa.carpals.ir' };
const CASES = [
  '/_next/static/chunks/a.js',
  'https://pwa.carpals.ir/_next/static/chunks/b.js',
  'https://evil.example/_next/static/a.js',
  '/api/v1/x',
  '//evil.example/_next/static/a.js',
];
const HTML = ['<script></script>', ':root { --x: 1 }', '<img src=x onerror=alert(1)>', ''];

function outcome(f: () => string): string {
  try {
    return `ok:${f()}`;
  } catch {
    return 'refused';
  }
}

describe('installTrustedTypesDefaultPolicy (R-13, src/instrumentation-client.ts)', () => {
  it('applies the same rules as the inline TRUSTED_TYPES_BOOT_SCRIPT', () => {
    let fromFn: Rules | undefined;
    let fromInline: Rules | undefined;
    installTrustedTypesDefaultPolicy({ location, trustedTypes: { createPolicy: (_n, r) => (fromFn = r) } });
    new Function('window', 'location', TRUSTED_TYPES_BOOT_SCRIPT)(
      { trustedTypes: { createPolicy: (_n: string, r: Rules) => (fromInline = r) } },
      location,
    );
    for (const u of CASES) expect(outcome(() => fromFn!.createScriptURL(u))).toBe(outcome(() => fromInline!.createScriptURL(u)));
    for (const h of HTML) expect(outcome(() => fromFn!.createHTML(h))).toBe(outcome(() => fromInline!.createHTML(h)));
    expect(fromFn!.createScriptURL('/_next/static/chunks/a.js')).toBe('/_next/static/chunks/a.js');
  });

  it('does nothing when the inline script already created the default policy, or without Trusted Types', () => {
    let calls = 0;
    installTrustedTypesDefaultPolicy({ location, trustedTypes: { defaultPolicy: {}, createPolicy: () => calls++ } });
    installTrustedTypesDefaultPolicy({ location });
    installTrustedTypesDefaultPolicy({
      location,
      trustedTypes: {
        createPolicy: () => {
          throw new TypeError('policy exists');
        },
      },
    });
    expect(calls).toBe(0);
  });
});
