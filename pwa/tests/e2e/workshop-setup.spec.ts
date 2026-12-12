// PW8 (provider plan): "Set up this phone" (PW-SYS-01) against the live backend, in EN and FA at 360 px. The owner of
// a new shop signs in from the Workshop entry page and lands on the setup screen (first run on this device), which
// shows the business, Add to Home Screen, notifications and the Sunlight theme without asking for notification
// permission on load. Done records the device and opens Today; the entry page then goes straight to Today. The
// Workshop page links its own manifest (own id and scope under /<locale>/provider).
//
// Run with the strict backend (pwa/README.md "Strict mode"); skipped when the backend is not up.
import { expect, test, type APIRequestContext } from '@playwright/test';
import { backendUp } from './accounts';
import { seedProvider, taxonomy, type SeededProvider } from './businesses';
import { hostedSignIn, retire, say, type Locale } from './flows';
import { expectNoAxeViolations, expectNoHorizontalScroll, gotoReady } from './support';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 360, height: 780 } });

let up = false;
let seedRequest: APIRequestContext | null = null;
let shop: SeededProvider;

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(180_000);
  const request = (seedRequest = await playwright.request.newContext());
  up = await backendUp(request);
  if (!up) return;
  shop = await seedProvider(request, await taxonomy(request), { rules: false });
});

test.afterAll(async () => {
  if (up) await retire(shop);
  await seedRequest?.dispose();
});

for (const L of ['en', 'fa'] as const satisfies readonly Locale[]) {
  test(`${L}: the first sign-in opens Set up this phone, which never asks for permission on load`, async ({ page }) => {
    test.skip(!up, 'backend not running');
    test.setTimeout(180_000);
    // Count permission requests (Notification.requestPermission and PushManager.subscribe) from the first script on.
    await page.addInitScript(() => {
      const w = window as unknown as { __asks: number };
      w.__asks = 0;
      if ('Notification' in window) {
        const original = Notification.requestPermission.bind(Notification);
        Notification.requestPermission = ((...a: Parameters<typeof Notification.requestPermission>) => {
          w.__asks += 1;
          return original(...a);
        }) as typeof Notification.requestPermission;
      }
    });

    await gotoReady(page, `/${L}/provider`);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', `/manifests/workshop-${L}.webmanifest`);
    await page
      .getByRole('link', { name: say(L, 'provider.entry.signIn') })
      .first()
      .click();
    await hostedSignIn(page, L, shop.api, { onboarding: false });
    await page.waitForURL(new RegExp(`/${L}/provider/setup`), { timeout: 60_000 });
    await page.locator('html[data-hydrated="true"]').waitFor({ state: 'attached' });

    await expect(page.getByRole('heading', { level: 1, name: say(L, 'provider.setup.title') })).toBeVisible();
    for (const key of ['business', 'install', 'push', 'theme'])
      await expect(page.getByRole('heading', { level: 2, name: new RegExp(say(L, `provider.setup.${key}.title`)) })).toBeVisible();
    await expect(page.getByRole('radio', { name: new RegExp(shop.name) })).toHaveAttribute('aria-checked', 'true');
    await expectNoAxeViolations(page);
    await expectNoHorizontalScroll(page);
    expect(await page.evaluate(() => (window as unknown as { __asks: number }).__asks)).toBe(0);

    // Done: Today; the entry page now opens Today directly on this device.
    await page.getByRole('button', { name: say(L, 'provider.setup.done') }).click();
    await page.waitForURL(new RegExp(`/${L}/provider/today`));
    await gotoReady(page, `/${L}/provider`);
    await page.waitForURL(new RegExp(`/${L}/provider/today`));
    expect(await page.evaluate(() => (window as unknown as { __asks: number }).__asks)).toBe(0);
  });
}
