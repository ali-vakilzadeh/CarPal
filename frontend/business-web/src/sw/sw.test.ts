// PP13.T1-T2: what the business web app's service worker decides (src/sw/model.ts): which requests it keeps, the
// offline page, how a push message reads and where a click on it goes.
import { describe, expect, it } from 'vitest';
import { OFFLINE_HEADERS, classify, clickTarget, localeOfPath, offlineHtml, parsePush, portalNotificationPath } from './model';

const ORIGIN = 'https://web.carpals.ir';
const req = (path: string, o: { method?: string; mode?: string; origin?: string } = {}) => ({
  url: new URL(path, o.origin ?? ORIGIN),
  origin: ORIGIN,
  method: o.method ?? 'GET',
  mode: o.mode ?? 'no-cors',
});

describe('worker request rules', () => {
  it('keeps only hashed build files, design-system files and icons; never a page, BFF or API answer', () => {
    expect(classify(req('/_next/static/chunks/app.js'))).toBe('static');
    // Unhashed: served from the cache while the network refreshes it, so a deploy's new tokens arrive.
    expect(classify(req('/ds/tokens.css'))).toBe('fresh');
    expect(classify(req('/icons/icon-192.png'))).toBe('fresh');
    expect(classify(req('/en/provider/dashboard', { mode: 'navigate' }))).toBe('page');
    expect(classify(req('/bff/api/v1/me'))).toBe('pass');
    expect(classify(req('/bff', { mode: 'navigate' }))).toBe('pass');
    expect(classify(req('/api/x'))).toBe('pass');
    expect(classify(req('/id/callback', { mode: 'navigate' }))).toBe('pass');
    expect(classify(req('/_next/static/x.js', { method: 'POST' }))).toBe('pass');
    expect(classify(req('/_next/static/x.js', { origin: 'https://cdn.example' }))).toBe('pass');
    expect(classify(req('/manifests/en.webmanifest'))).toBe('pass');
    // A path that only starts like a reserved one is still the app's.
    expect(classify(req('/identity', { mode: 'navigate' }))).toBe('page');
  });

  it('answers a failed navigation with a script-free offline page in the page language', () => {
    expect(localeOfPath('/en/provider')).toBe('en');
    expect(localeOfPath('/en')).toBe('en');
    expect(localeOfPath('/fa/provider')).toBe('fa');
    expect(localeOfPath('/english')).toBe('fa');
    const fa = offlineHtml('fa', '/fa/provider?x="<y>"');
    expect(fa).toContain('dir="rtl"');
    expect(fa).not.toContain('<script');
    expect(fa).toContain('href="/fa/provider?x=&#34;&#60;y&#62;&#34;"');
    expect(offlineHtml('en', '/en')).toContain('You are offline');
    expect(OFFLINE_HEADERS['cache-control']).toBe('no-store');
    expect(OFFLINE_HEADERS['content-security-policy']).toContain("default-src 'none'");
  });
});

describe('worker push', () => {
  it('reads the backend message, plain text and nothing, with a fallback title and body', () => {
    const p = parsePush(
      JSON.stringify({
        title: ' New request ',
        body: 'Oil change',
        data: { notification_id: 'n1', template_key: 'appointment.request_received' },
      }),
      'en',
    );
    expect(p).toEqual({
      title: 'New request',
      body: 'Oil change',
      notificationId: 'n1',
      templateKey: 'appointment.request_received',
      organizationContextId: null,
    });
    expect(parsePush(JSON.stringify({ organization_context_id: 'org-1' }), 'en').organizationContextId).toBe('org-1');
    expect(parsePush(JSON.stringify({ data: { organization_context_id: 'org-2' } }), 'en').organizationContextId).toBe('org-2');
    expect(parsePush('hello', 'en')).toMatchObject({ title: 'CarPal Business', body: 'hello', notificationId: null });
    expect(parsePush(null, 'fa')).toMatchObject({ title: 'کارپال کسب‌وکار', body: 'یک اعلان تازه دارید.' });
    expect(parsePush(JSON.stringify({ title: 'x'.repeat(500) }), 'en').title).toHaveLength(120);
  });

  it('opens the portal for a business push and the consumer PWA for a personal one', () => {
    const pwa = { pwaUrl: 'https://pwa.carpals.ir' };
    expect(clickTarget({ notificationId: 'n1', templateKey: 'review.received', organizationContextId: 'org-1' }, pwa)).toBe(
      '/provider/dashboard?open=n1&org=org-1',
    );
    expect(clickTarget({ notificationId: 'n2', templateKey: 'review.approval_needed', organizationContextId: null }, pwa)).toBe(
      '/provider/dashboard?open=n2',
    );
    expect(clickTarget({ notificationId: 'n 3', templateKey: 'service.reminder', organizationContextId: null }, pwa)).toBe(
      'https://pwa.carpals.ir/notifications?open=n%203',
    );
    expect(clickTarget({ notificationId: null, templateKey: null, organizationContextId: null }, pwa)).toBe(
      'https://pwa.carpals.ir/notifications',
    );
    expect(portalNotificationPath(null, null)).toBe('/provider/dashboard');
  });
});
