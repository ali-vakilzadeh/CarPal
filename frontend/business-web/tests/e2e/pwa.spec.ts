// Provider plan PP13: the portal as an installable app on the office computer, and the phone-width pass.
// Without the backend: the manifests, the worker script and the icons are served with their own headers (the proxy
// skips paths with an extension). With it (strict mode for the acceptance run: README "Strict sign-in"): a signed-in
// owner's pages never ask for notification permission (the acceptance line), the worker registers under the page's
// Trusted Types policy, Chromium finds the app installable, and onboarding and the requests page (list and an open
// request) fit 360 px in English and Persian with no axe violations.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { backendUp } from './account';
import { ok, readyBusiness, signIn, type Json } from './portal';

test.describe('installable app files', () => {
  test('the manifest of each language, the worker script and the icons', async ({ request }) => {
    for (const [locale, name, dir] of [
      ['en', 'CarPal Business', 'ltr'],
      ['fa', 'کارپال کسب‌وکار', 'rtl'],
    ] as const) {
      const res = await request.get(`/manifests/${locale}.webmanifest`);
      expect(res.status()).toBe(200);
      expect(res.headers()['content-type']).toContain('application/manifest+json');
      expect(await res.json()).toMatchObject({
        id: '/',
        name,
        dir,
        start_url: `/${locale}/provider?source=pwa`,
        scope: '/',
        display: 'standalone',
      });
    }
    expect((await request.get('/manifests/de.webmanifest')).status()).toBe(404);

    const sw = await request.get('/sw.js');
    expect(sw.status()).toBe(200);
    expect(sw.headers()['content-type']).toContain('javascript');
    expect(sw.headers()['cache-control']).toContain('no-cache');
    expect(sw.headers()['service-worker-allowed']).toBe('/');
    expect(await sw.text()).toMatch(/^self\.__CARPAL_WEB_SW__=/);

    for (const icon of ['icon-192', 'icon-512', 'maskable-512', 'apple-touch-icon', 'badge-96']) {
      const res = await request.get(`/icons/${icon}.png`);
      expect(res.status(), icon).toBe(200);
      expect(res.headers()['content-type']).toBe('image/png');
    }
  });
});

test.describe('signed in', () => {
  test.beforeEach(async ({ request }) => {
    test.skip(!(await backendUp(request)), 'needs the backend (`pnpm int:env backend` in backend/)');
  });
  test.describe.configure({ mode: 'default', timeout: 300_000 });

  /** Counts Notification.requestPermission calls in every page of the context. */
  async function countPermissionAsks(page: Page) {
    await page.addInitScript(() => {
      const w = window as unknown as { __asks: number; Notification?: { requestPermission: () => Promise<string> } };
      w.__asks = 0;
      if (!w.Notification) return;
      const real = w.Notification.requestPermission.bind(w.Notification);
      w.Notification.requestPermission = () => {
        w.__asks++;
        return real();
      };
    });
  }
  const asks = (page: Page) => page.evaluate(() => (window as unknown as { __asks: number }).__asks);

  /** No horizontal scroll at this width, and no axe violations of WCAG 2 A/AA. */
  async function fits(page: Page, label: string) {
    await page.locator('html[data-hydrated="true"]').waitFor({ state: 'attached' });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const wide =
      overflow > 0
        ? await page.evaluate(() => {
            const limit = document.documentElement.clientWidth;
            const clipped = (el: Element) => {
              for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
                if (getComputedStyle(up).overflowX !== 'visible') return true;
              }
              return false;
            };
            return [...document.querySelectorAll('body *')]
              .filter((el) => el.getBoundingClientRect().right > limit + 0.5 || el.getBoundingClientRect().left < -0.5)
              .filter((el) => !clipped(el) && getComputedStyle(el).position !== 'absolute')
              .slice(0, 8)
              .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ').join('.')}`);
          })
        : [];
    expect(overflow, `${label}: horizontal overflow at ${wide.join(', ')}`).toBeLessThanOrEqual(0);
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(
      axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
      `${label}: axe`,
    ).toEqual([]);
  }

  test('never asks for notification permission on load; the worker registers and the app is installable', async ({ page }) => {
    await countPermissionAsks(page);
    const orgId = await readyBusiness(page, 'Pwa Garage');
    await ok(page, 'POST', `/v1/orgs/${orgId}/provider/publish`);
    for (const path of ['/en/provider/dashboard', '/en/provider/requests', '/en/provider/settings', '/fa/provider/dashboard']) {
      await page.goto(path);
      await page.locator('html[data-hydrated="true"]').waitFor({ state: 'attached' });
      await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', `/manifests/${path.slice(1, 3)}.webmanifest`);
      expect(await asks(page), path).toBe(0);
    }
    // The worker comes through the carpal-sw Trusted Types policy; a refusal would leave no registration.
    const script = await page.evaluate(async () => {
      const reg = await Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => setTimeout(() => r(null), 20_000))]);
      return reg?.active?.scriptURL ?? null;
    });
    expect(script).toMatch(/\/sw\.js$/);
    // No push UI without a VAPID key in this deployment (PRV-BR-06).
    await page.goto('/en/provider/settings');
    await expect(page.getByRole('heading', { name: 'What you hear about, and where' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('push-device')).toHaveCount(0);

    await page.goto('/en/provider/dashboard');
    await page.locator('html[data-hydrated="true"]').waitFor({ state: 'attached' });
    const cdp = await page.context().newCDPSession(page);
    const { installabilityErrors } = (await cdp.send('Page.getInstallabilityErrors')) as { installabilityErrors: { errorId: string }[] };
    // Every Playwright context is incognito, where Chromium never installs; any other error is the app's.
    expect(installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito')).toEqual([]);
    expect(await asks(page)).toBe(0);
  });

  test('onboarding and requests fit 360 px in English and Persian', async ({ page, browser }) => {
    // The owner: a published business.
    const orgId = await readyBusiness(page, 'Narrow Garage');
    await ok(page, 'POST', `/v1/orgs/${orgId}/provider/publish`);
    const locationId = ((await ok(page, 'GET', `/v1/orgs/${orgId}/locations?limit=5`)) as { items: Json[] }).items[0]!.id as string;
    const system = ((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/service-categories?limit=5`)) as { items: Json[] }).items[0]!
      .taxonomy_node_id as string;

    // A second person without a business: onboarding step 1 at 360 px, then they file a request as a customer.
    const ctx = await browser.newContext({ viewport: { width: 360, height: 740 } });
    const customer = await ctx.newPage();
    await signIn(customer, '/en/provider/start', 'p360');
    await customer.waitForURL(/\/en\/provider\/start/, { timeout: 60_000 });
    await expect(customer.getByRole('heading', { name: 'Start your business' })).toBeVisible({ timeout: 30_000 });
    await fits(customer, 'start step 1 en');
    await customer.goto('/fa/provider/start');
    await expect(customer.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
    await fits(customer, 'start step 1 fa');
    const models = (
      (await ok(customer, 'GET', '/v1/taxonomy/nodes?type=vehicle_model&limit=100')) as {
        items: { id: string; parent_id?: string | null }[];
      }
    ).items;
    const model = models.find((m) => m.parent_id)!;
    const vehicle = await ok(customer, 'POST', '/v1/me/vehicles', { brand_node_id: model.parent_id, model_node_id: model.id, year: 2014 });
    const from = new Date(Date.now() + 50 * 3_600_000);
    from.setUTCMinutes(0, 0, 0);
    const appt = await ok(customer, 'POST', '/v1/me/appointments', {
      provider_organization_id: orgId,
      provider_location_id: locationId,
      vehicle_id: vehicle.id,
      source: 'direct_search',
      appointment_type: 'repair',
      service_mode: 'in_shop',
      service_system_node_id: system,
      description: 'Grinding noise when braking at low speed',
      content_locale: 'en',
      urgency_level: 'medium',
      time_windows: [{ start_at: from.toISOString(), end_at: new Date(from.getTime() + 3 * 3_600_000).toISOString(), priority: 1 }],
      submit: true,
    });
    await ctx.close();

    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/en/provider/start?step=services');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
    await fits(page, 'start later step en');
    for (const locale of ['en', 'fa']) {
      await page.goto(`/${locale}/provider/requests`);
      await expect(page.locator(`a[href$="?r=${appt.id as string}"]`)).toBeVisible({ timeout: 30_000 });
      await fits(page, `requests list ${locale}`);
      await page.goto(`/${locale}/provider/requests?r=${appt.id as string}`);
      await expect(page.getByText('Grinding noise when braking at low speed').first()).toBeVisible({ timeout: 30_000 });
      await fits(page, `request open ${locale}`);
    }
  });
});
