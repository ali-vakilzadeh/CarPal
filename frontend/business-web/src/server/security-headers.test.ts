import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy, createNonce, originsOf, pageSecurityHeaders } from './security-headers';

describe('page security headers of the business origin (SEC-WEB-4, PP1b.T4)', () => {
  it('never lets a page be framed, cached or indexed', () => {
    const h = pageSecurityHeaders({ nonce: 'n', dev: false, https: true, hsts: true });
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['cache-control']).toBe('private, no-store');
    expect(h['x-robots-tag']).toBe('noindex, nofollow');
    expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(h['cross-origin-opener-policy']).toBe('same-origin');
    expect(h['cross-origin-resource-policy']).toBe('same-origin');
    expect(h['strict-transport-security']).toMatch(/^max-age=/);
  });

  it('uses a nonce with strict-dynamic and Trusted Types outside next dev', () => {
    const csp = contentSecurityPolicy({ nonce: 'abc', dev: false, https: false });
    expect(csp).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(csp).toContain("require-trusted-types-for 'script'");
    expect(csp).not.toContain('unsafe-eval');
    expect(contentSecurityPolicy({ nonce: 'abc', dev: true, https: false })).toContain("'unsafe-eval'");
  });

  it('admits the installable app: its own manifest, its worker and the worker script policy (PP13.T1)', () => {
    const csp = contentSecurityPolicy({ nonce: 'abc', dev: false, https: true });
    expect(csp).toContain("manifest-src 'self'");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain('trusted-types nextjs nextjs#bundler default carpal-sw');
  });

  it('allows passkey sign-in and nothing else: no geolocation or camera off the consumer origin', () => {
    const p = pageSecurityHeaders({ nonce: 'n', dev: false, https: false, hsts: false })['permissions-policy'];
    expect(p).toContain('publickey-credentials-get=(self)');
    expect(p).toContain('publickey-credentials-create=()');
    expect(p).toContain('geolocation=()');
    expect(p).toContain('camera=()');
    expect(p!.match(/=\(self\)/g)).toHaveLength(1);
  });

  it('allows the storage host only, for display copies and the signed upload PUT', () => {
    const csp = contentSecurityPolicy({
      nonce: 'n',
      dev: false,
      https: true,
      mediaOrigins: originsOf('https://media.carpals.ir/x?y=1'),
    });
    expect(csp).toContain("img-src 'self' data: blob: https://media.carpals.ir");
    expect(csp).toContain("media-src 'self' https://media.carpals.ir");
    expect(csp).toContain("connect-src 'self' https://media.carpals.ir");
    expect(contentSecurityPolicy({ nonce: 'n', dev: false, https: true })).not.toContain('media-src');
    expect(originsOf('not a url')).toEqual([]);
  });

  it('has no third-party origin besides the storage host', () => {
    const csp = contentSecurityPolicy({ nonce: 'n', dev: false, https: true });
    expect(csp).toContain("connect-src 'self';");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).not.toMatch(/https:\/\//);
  });

  it('admits a configured map style origin for images and fetches, and none by default (PP3.T3)', () => {
    const csp = contentSecurityPolicy({ nonce: 'n', dev: false, https: true, tileOrigins: originsOf('https://tiles.example/style.json') });
    expect(csp).toContain("img-src 'self' data: blob: https://tiles.example");
    expect(csp).toContain("connect-src 'self' https://tiles.example");
    expect(contentSecurityPolicy({ nonce: 'n', dev: false, https: true, tileOrigins: [] })).toContain("connect-src 'self';");
  });

  it('makes a fresh nonce each time', () => {
    expect(createNonce()).not.toBe(createNonce());
    expect(atob(createNonce())).toHaveLength(16);
  });
});
