// Provider plan PP1b: the hosted sign-in of the business web app against the live backend (strict mode for the
// acceptance run: README "Strict sign-in"). A user made by the CarPal app's sign-up signs in with
// a mailed code, lands on the provider shell (no business yet), the BFF refuses admin-plane paths with 404, and sign
// out ends the session. The sign-in page carries SEC-WEB-4's headers and the workshop panel (PRV-OQ-10).
import { expect, test, type Page } from '@playwright/test';
import { backendUp, createUser, mailedCode, now } from './account';

test.beforeEach(async ({ request }) => {
  test.skip(!(await backendUp(request)), 'needs the backend (`pnpm int:env backend` in backend/)');
});
// Sign-up and sign-in solve proofs of work in strict mode.
test.describe.configure({ timeout: 120_000 });

async function onHostedSignin(page: Page) {
  await page.waitForURL(/\/id\/signin\?interaction_id=/);
  await page.locator('html[data-hydrated="true"]').waitFor({ state: 'attached' });
}

test('sign in with a mailed code, the shell without a business, admin paths 404, sign out @pilot', async ({ page, context }) => {
  const email = await createUser('code');
  await page.goto('/en/provider/dashboard');
  await onHostedSignin(page);
  await page.getByLabel(/^(Mobile number or email|Email)$/).fill(email);
  const since = now();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('textbox', { name: 'Digit 1 of 6' }).fill(await mailedCode(email, since));

  // Back on the page that was asked for: signed in, no business yet.
  await page.waitForURL(/\/en\/provider\/dashboard$/, { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'You have no business on CarPal yet' })).toBeVisible();
  const session = await (await page.request.get('/bff/session')).json();
  expect(session).toMatchObject({ signed_in: true });
  // The browser holds no token (GD-12): only the session, preference and keep-signed-in cookies, none of them a JWT.
  for (const c of await context.cookies()) expect(c.value, c.name).not.toMatch(/^ey[\w-]+\.ey[\w-]+\./);
  expect((await context.cookies()).map((c) => c.name)).toContain('__Host-cpw_sid');

  // Organization and consumer calls go through; admin-plane and auth-host paths answer 404 at the BFF.
  expect((await page.request.get('/api/v1/me')).status()).toBe(200);
  for (const path of ['/api/v1/admin/flags', '/api/v1/admin/staff/me', '/api/oauth/token'])
    expect((await page.request.get(path)).status(), path).toBe(404);

  // Sign out: back to the hosted sign-in, and the BFF no longer has a session.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await onHostedSignin(page);
  expect(await (await page.request.get('/bff/session')).json()).toMatchObject({ signed_in: false });
  expect((await page.request.get('/api/v1/me')).status()).toBe(401);
});

test('Persian sign-in page: rtl, SEC-WEB-4 headers, the workshop panel with a QR code on a desktop', async ({ page }) => {
  await page.goto('/fa/provider/dashboard');
  await onHostedSignin(page);
  const res = await page.request.get(page.url());
  const h = res.headers();
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['cross-origin-opener-policy']).toBe('same-origin');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fa');
  const workshop = page.getByRole('link', { name: /کارپال تعمیرگاه/ });
  await expect(workshop).toHaveAttribute('href', /\/fa\/provider$/);
  await expect(page.getByRole('img', { name: /QR|کد/ })).toBeVisible();
});
