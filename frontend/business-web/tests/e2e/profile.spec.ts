// Provider plan PP7: Reza corrects his profile in the business web against the live backend (strict mode for the
// acceptance run: README "Strict sign-in"). A draft business is published from Preview and publish; the description is
// then edited on the Business tab, and the public profile a customer opens (W-PUB-02, public.org_get) shows the new
// text (acceptance: "A published change appears on W-PUB-02"). A certificate added on the Certifications tab is listed
// with the review status the server gives it.
import { expect, test } from '@playwright/test';
import { backendUp } from './account';
import { ok, readyBusiness, type Json } from './portal';

test.beforeEach(async ({ request }) => {
  test.skip(!(await backendUp(request)), 'needs the backend (`pnpm int:env backend` in backend/)');
});

test('Ch.4: a saved profile change appears on the public profile', async ({ page }) => {
  test.setTimeout(240_000);
  const orgId = await readyBusiness(page, 'Profile Garage');

  // Publish from the preview tab (a draft business offers it).
  await page.goto('/en/provider/profile?tab=preview');
  await page.getByRole('button', { name: 'Publish my business' }).click();
  await expect(page.getByText('Your profile is public')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Publish my business' })).toHaveCount(0);
  const slug = ((await ok(page, 'GET', `/v1/orgs/${orgId}`)) as Json).slug as string;
  expect(slug).toBeTruthy();

  // Edit the description on the Business tab; it is live at once.
  const marker = `BMW and Mercedes suspension ${Date.now() % 100_000}`;
  await page.goto('/en/provider/profile');
  await expect(page.getByTestId('live-note')).toContainText('shows to customers at once', { timeout: 30_000 });
  await page.getByLabel('About the business in English (optional)').fill(marker);
  await page.getByLabel(/About the business in Persian/).fill(marker);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Changes saved. Customers see them now.')).toBeVisible({ timeout: 30_000 });

  // W-PUB-02 reads the public profile by its address.
  await expect
    .poll(async () => ((await ok(page, 'GET', `/v1/public/orgs/${encodeURIComponent(slug)}`)) as Json).description, { timeout: 30_000 })
    .toMatchObject({ text: marker });

  // A certificate, listed with its review status.
  await page.goto('/en/provider/profile?tab=certifications');
  await page.getByRole('button', { name: 'Add a certificate' }).click();
  await page.getByRole('button', { name: 'Industry or training body' }).click();
  await page.getByLabel('Certificate name').fill('Suspension systems course');
  await page.getByLabel('Issued by').fill('Tehran Technical Training Centre');
  await page.getByRole('button', { name: 'Add certificate' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Certificate added' })).toBeVisible({ timeout: 30_000 });
  const row = page.getByTestId('certification').filter({ hasText: 'Suspension systems course' });
  await expect(row).toBeVisible();
  const listed = ((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/certifications?limit=10`)) as { items: Json[] }).items;
  const status = listed.find((c) => c.name === 'Suspension systems course')!.verification_status as string;
  const words: Record<string, string> = { unverified: 'Not reviewed', pending: 'In review', verified: 'Verified' };
  await expect(row).toContainText(words[status] ?? status);
});
