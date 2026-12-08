// R-13 (backend BE-Integration-plan T2.1): notFound() and forbidden() thrown by a page render their W-SYS-01 page
// in the production build, whose CSP enforces Trusted Types. Next.js 16 draws these boundaries on the client from an
// empty error shell (src/app/[locale]/not-found.tsx); the console met a blank page there (admin console D-26).
import { expect, test } from '@playwright/test';
import { decideCookies } from './support';

for (const { path, status } of [
  { path: '/en/dev-kit/missing', status: 404 },
  { path: '/fa/dev-kit/missing', status: 404 },
  { path: '/en/dev-kit/forbidden', status: 403 },
  // Real routes whose page throws notFound() for an unknown slug or id.
  { path: '/en/shop/no-such-shop-r13', status: 404 },
  { path: '/fa/post/00000000-0000-0000-0000-000000000000', status: 404 },
]) {
  test(`R-13: ${path} renders its system page (${status}) without a CSP or Trusted Types violation`, async ({ page, context, baseURL }) => {
    await decideCookies(context, baseURL!);
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`));
    });
    const res = await page.goto(path);
    expect(res?.status()).toBe(status);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect((await page.locator('main').innerText()).trim().length).toBeGreaterThan(0);
    expect(errors.filter((e) => /CSP violation|TrustedHTML|TrustedScript|Trusted Type/i.test(e))).toEqual([]);
  });
}
