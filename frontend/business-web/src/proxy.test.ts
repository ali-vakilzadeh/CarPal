import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { proxy } from './proxy';

const BASE = 'http://localhost:3400';
const request = (path: string, headers: Record<string, string> = {}) => new NextRequest(new URL(path, BASE), { headers });

describe('proxy (PP2b.T1 locale routing)', () => {
  it('sends / to the deployment default locale, without a trailing slash', () => {
    const res = proxy(request('/'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe(`${BASE}/fa`);
    expect(res.headers.get('vary')).toContain('Accept-Language');
  });

  it('uses the remembered locale, then Accept-Language', () => {
    expect(proxy(request('/', { cookie: 'cpw_locale=en' })).headers.get('location')).toBe(`${BASE}/en`);
    expect(proxy(request('/', { 'accept-language': 'en-US,en;q=0.9' })).headers.get('location')).toBe(`${BASE}/en`);
  });

  it('keeps the path and the query of the Workshop\'s "Open in Web UI" link', () => {
    const res = proxy(request('/provider/dashboard?org=0190a0b0-0000-7000-8000-000000000001'));
    expect(res.headers.get('location')).toBe(`${BASE}/fa/provider/dashboard?org=0190a0b0-0000-7000-8000-000000000001`);
  });

  it('serves a localized page, stores its locale and passes it on', () => {
    const res = proxy(request('/en/provider/dashboard?org=x'));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-request-x-carpal-locale')).toBe('en');
    expect(res.headers.get('x-middleware-request-x-carpal-path')).toBe('/en/provider/dashboard?org=x');
    expect(res.cookies.get('cpw_locale')?.value).toBe('en');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });

  it('stores a theme choice and drops the parameter; auto deletes it; unknown values are ignored', () => {
    const sun = proxy(request('/fa/provider/reviews?theme=sun&x=1'));
    expect(sun.status).toBe(303);
    expect(sun.headers.get('location')).toBe(`${BASE}/fa/provider/reviews?x=1`);
    expect(sun.cookies.get('cpw_theme')?.value).toBe('sun');

    const auto = proxy(request('/fa?theme=auto', { cookie: 'cpw_theme=dark' }));
    expect(auto.headers.get('set-cookie')).toMatch(/cpw_theme=;.*Max-Age=0/i);

    const neon = proxy(request('/en?theme=neon'));
    expect(neon.headers.get('location')).toBe(`${BASE}/en`);
    expect(neon.cookies.get('cpw_theme')).toBeUndefined();
  });

  it('the sign-in pages speak the language of ui_locales and keep no locale segment', () => {
    const res = proxy(request('/id/signin?ui_locales=en', { cookie: 'cpw_locale=fa' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-request-x-carpal-locale')).toBe('en');
    expect(res.cookies.get('cpw_locale')).toBeUndefined();
  });
});
