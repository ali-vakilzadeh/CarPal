// The business web app's settings on the shared BFF (PP2.T0; behaviour from PP1.T2): no guests, the portal client with
// DPoP-bound tokens, its own session cookie, and the portal audience (organization routes yes, admin plane and auth
// host no). The shared behaviour itself is tested in shared/bff (run from pwa/).
import { describe, expect, it } from 'vitest';
import { testBff, type Recorded } from '@carpal/bff/test-support';
import { AUTH_BROWSER_ROUTES, DEFAULT_LIFETIMES, PortalAllowlist, SESSION_COOKIE } from './index';

const portal = () =>
  testBff(
    { clientId: 'cp-web-portal', ssrClientId: undefined, guests: false, sessionCookie: SESSION_COOKIE, ...DEFAULT_LIFETIMES },
    { allowlist: new PortalAllowlist(), authRoutes: AUTH_BROWSER_ROUTES },
  );
// Sign-in reads me.get once for the session view; the tests look at the calls the browser made after it.
const apiCalls = (calls: Recorded[]) => calls.filter((c) => c.url.startsWith('http://api.test') && !c.url.endsWith('/v1/me'));

describe('business web BFF', () => {
  it('answers 401 UNAUTHENTICATED to a signed-out request without calling the backend', async () => {
    const { browser, backend } = await portal();
    const res = await browser.fetch('/api/v1/config/client');
    expect(res.status).toBe(401);
    expect(apiCalls(backend.calls)).toHaveLength(0);
    expect(backend.calls.some((c) => c.url.endsWith('/oauth/token'))).toBe(false);
  });

  it('signs in with its own session cookie and sends DPoP-bound cp-web-portal tokens', async () => {
    const { browser, backend } = await portal();
    backend.bindUserTokens = true;
    const cb = await browser.signIn(backend);
    expect(cb.headers.getSetCookie().some((c) => c.startsWith(`${SESSION_COOKIE}=`))).toBe(true);
    expect(browser.cookies.has('__Host-cp_sid')).toBe(false);
    backend.api.handler = () => Response.json({});
    expect((await browser.fetch('/api/v1/config/client')).status).toBe(200);
    const call = apiCalls(backend.calls).at(-1)!;
    expect(call.headers.get('authorization')).toMatch(/^DPoP at-\d+$/);
    expect(call.headers.get('carpal-client')).toBe('cp-web-portal/0.1.0 (web 1.0)');
  });

  it('forwards organization routes and refuses the admin plane and auth-host operations (SEC-WEB-5)', async () => {
    const { browser, backend } = await portal();
    await browser.signIn(backend);
    backend.api.handler = () => Response.json({ items: [] });
    const org = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    expect((await browser.fetch(`/api/v1/orgs/${org}/members`)).status).toBe(200);
    expect((await browser.fetch(`/api/v1/orgs/${org}/provider/appointments`)).status).toBe(200);
    expect((await browser.fetch(`/api/v1/orgs/${org}/fleet/dashboard`)).status).toBe(200);
    expect((await browser.fetch('/api/v1/admin/flags')).status).toBe(404);
    expect(apiCalls(backend.calls)).toHaveLength(3);
  });
});
