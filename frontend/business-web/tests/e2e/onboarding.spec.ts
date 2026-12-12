// Provider plan PP3: a new owner creates a business in the Web UI against the live backend (strict mode for the
// acceptance run: README "Strict sign-in"). Step 1 creates the business, the wizard moves to the location step and
// the business becomes the active one; leaving and coming back resumes where the owner left. The map needs WebGL:
// when the headless browser has none, the step shows its no-map notice and the test checks the resume without a pin.
import { expect, test, type Page } from '@playwright/test';
import { backendUp, createUser, mailedCode, now } from './account';

test.beforeEach(async ({ request }) => {
  test.skip(!(await backendUp(request)), 'needs the backend (`pnpm int:env backend` in backend/)');
});
// Sign-up and sign-in solve proofs of work in strict mode.
test.describe.configure({ timeout: 180_000 });

async function signIn(page: Page, path: string) {
  const email = await createUser('onb');
  await page.goto(path);
  await page.waitForURL(/\/id\/signin\?interaction_id=/);
  await page.locator('html[data-hydrated="true"]').waitFor({ state: 'attached' });
  await page.getByLabel(/^(Mobile number or email|Email)$/).fill(email);
  const since = now();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('textbox', { name: 'Digit 1 of 6' }).fill(await mailedCode(email, since));
  return email;
}

test('a new owner creates a business, reaches the location step and resumes there @pilot', async ({ page }) => {
  const email = await signIn(page, '/en/provider/start');
  await page.waitForURL(/\/en\/provider\/start/, { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Start your business' })).toBeVisible({ timeout: 30_000 });
  // The e-mail comes from the account.
  await expect(page.getByLabel('Business e-mail')).toHaveValue(email);

  // Step 1: the terms are required.
  const name = `Onb Garage ${Date.now() % 100_000}`;
  await page.getByLabel('Business name').fill(name);
  await page.getByLabel('Business phone').fill('0912 345 6789');
  await page.getByRole('button', { name: 'Create the business' }).click();
  await expect(page.getByText('Accept the terms to create the business.')).toBeVisible();
  await page.getByLabel('I accept the CarPal terms for my business.').check();
  await page.getByRole('button', { name: 'Create the business' }).click();

  // Step 2: the location.
  await page.waitForURL(/\/en\/provider\/start\?step=location/, { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Where is the workshop?' })).toBeVisible({ timeout: 30_000 });

  // The business exists and the owner holds it.
  const memberships = (await (await page.request.get('/api/v1/me/memberships')).json()) as {
    items: { role: string; organization: { name: string; status: string } | null }[];
  };
  expect(memberships.items.find((m) => m.organization?.name === name)).toMatchObject({
    role: 'provider_owner',
    organization: { status: 'draft' },
  });

  const noMap = page.getByText('The map cannot open in this browser', { exact: false });
  const map = page.getByRole('region', { name: /Map: move it/ });
  await expect(noMap.or(map).first()).toBeVisible({ timeout: 30_000 });
  let resumeAt = 'location';
  if (!(await noMap.isVisible())) {
    // Drag the map: the pin is at its centre.
    const box = (await map.boundingBox())!;
    const x = box.x + box.width / 3;
    const y = box.y + box.height * 0.6;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let k = 1; k <= 10; k++) await page.mouse.move(x + 6 * k, y + 4 * k);
    await page.mouse.up();
    await expect(page.getByText('The pin is set')).toBeVisible({ timeout: 10_000 });
    await page.getByLabel('Street and number').fill('Valiasr Street 12');
    await page.getByLabel('City').fill('Tehran');
    await page.getByRole('button', { name: 'Save and continue' }).click();
    const far = page.getByRole('button', { name: 'Save anyway' });
    const later = page.getByRole('status').getByText('Finish this step in CarPal Workshop');
    await expect(far.or(later).first()).toBeVisible({ timeout: 30_000 });
    if (await far.isVisible()) await far.click();
    await expect(later).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/step=services/);
    resumeAt = 'services';
  }

  // Leave, then come back without a step in the address: the wizard resumes where the owner left.
  await page.goto('/en/provider/dashboard');
  await page.goto('/en/provider/start');
  await page.waitForURL(new RegExp(`/en/provider/start\\?step=${resumeAt}`), { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: resumeAt === 'location' ? 'Where is the workshop?' : 'What do you repair?' })).toBeVisible(
    { timeout: 30_000 },
  );
});
