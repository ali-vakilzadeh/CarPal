// Sign-in URLs of the business web app (PP2b): every sign-in returns straight to the page it started from.
import { describe, expect, it } from 'vitest';
import { buildLoginUrl, safeNextPath } from './login-url';

const returnTo = (url: string) => new URL(url, 'http://x').searchParams.get('return_to');

describe('login URLs', () => {
  it('returns straight to the page, with the options the hosted sign-in reads', () => {
    const url = buildLoginUrl({ returnTo: '/en/provider/dashboard?org=o1', locale: 'en', screen: 'signup', intent: 'i1' });
    expect(url.startsWith('/bff/login?')).toBe(true);
    expect(returnTo(url)).toBe('/en/provider/dashboard?org=o1');
    const q = new URL(url, 'http://x').searchParams;
    expect([q.get('locale'), q.get('screen'), q.get('intent'), q.get('prompt')]).toEqual(['en', 'signup', 'i1', null]);
  });

  it('step-up comes straight back; switch account asks for credentials', () => {
    const q = new URL(buildLoginUrl({ returnTo: '/fa/provider/team', stepUp: 'aal2' }), 'http://x').searchParams;
    expect([q.get('return_to'), q.get('step_up')]).toEqual(['/fa/provider/team', 'aal2']);
    expect(new URL(buildLoginUrl({ returnTo: '/fa', switchAccount: true }), 'http://x').searchParams.get('prompt')).toBe('login');
  });

  it('accepts only same-origin app paths', () => {
    expect(safeNextPath('/fa/provider')).toBe('/fa/provider');
    for (const bad of ['//evil.example', 'https://evil.example', '/\\evil', '/bff/logout', '/api/v1/me', '/id/oauth/authorize', null, '']) {
      expect(safeNextPath(bad)).toBeNull();
    }
    expect(returnTo(buildLoginUrl({ returnTo: 'https://evil.example', locale: 'en' }))).toBe('/en');
  });
});
