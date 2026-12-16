// Provider plan PP5 (T1-T2): Neda's Ch.5 path on desktop against the live backend (strict mode for the acceptance
// run: README "Strict sign-in"). A customer files two requests with a published business, one safety-critical; the
// owner's requests page lists the safety one first, opening it marks it as being reviewed and shows the safety banner,
// and the owner proposes another time with a note the customer can read. The dashboard flags the safety-critical one.
// Completion (Ch.7) and private customer notes are jobs.spec.ts (PP5b).
import { expect, test, type Page } from '@playwright/test';
import { backendUp } from './account';
import { ok, readyBusiness, signIn, type Json } from './portal';

test.beforeEach(async ({ request }) => {
  test.skip(!(await backendUp(request)), 'needs the backend (`pnpm int:env backend` in backend/)');
});

type Node = { id: string; parent_id?: string | null };

/** A customer (a second browser context) files a request with the business; returns the appointment id. */
async function fileRequest(
  customer: Page,
  shop: { orgId: string; locationId: string; system: string },
  vehicleId: string,
  urgency: 'safety_critical' | 'medium',
  description: string,
) {
  const from = new Date(Date.now() + 50 * 3_600_000);
  from.setUTCMinutes(0, 0, 0);
  const appt = await ok(customer, 'POST', '/v1/me/appointments', {
    provider_organization_id: shop.orgId,
    provider_location_id: shop.locationId,
    vehicle_id: vehicleId,
    source: 'direct_search',
    appointment_type: 'repair',
    service_mode: 'in_shop',
    service_system_node_id: shop.system,
    description,
    content_locale: 'en',
    urgency_level: urgency,
    time_windows: [{ start_at: from.toISOString(), end_at: new Date(from.getTime() + 3 * 3_600_000).toISOString(), priority: 1 }],
    submit: true,
  });
  return appt.id as string;
}

test('Ch.5: the safety request first, reviewing on open, and a proposed time with a note', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const orgId = await readyBusiness(page, 'Req Garage');
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/publish`);
  const locationId = ((await ok(page, 'GET', `/v1/orgs/${orgId}/locations?limit=5`)) as { items: Json[] }).items[0]!.id as string;
  const system = ((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/service-categories?limit=5`)) as { items: Json[] }).items[0]!
    .taxonomy_node_id as string;

  // The customer: a new user signed in on the same portal (it forwards consumer calls), with one car.
  const ctx = await browser.newContext();
  const customer = await ctx.newPage();
  await signIn(customer, '/en/provider', 'req');
  await customer.waitForURL(/\/en\/provider/, { timeout: 60_000 });
  const models = ((await ok(customer, 'GET', '/v1/taxonomy/nodes?type=vehicle_model&limit=100')) as { items: Node[] }).items;
  const model = models.find((m) => m.parent_id)!;
  const vehicle = await ok(customer, 'POST', '/v1/me/vehicles', { brand_node_id: model.parent_id, model_node_id: model.id, year: 2014 });
  const shop = { orgId, locationId, system };
  const plain = await fileRequest(customer, shop, vehicle.id as string, 'medium', 'Service light came on');
  const urgent = await fileRequest(customer, shop, vehicle.id as string, 'safety_critical', 'Brake pedal goes to the floor');

  // The dashboard counts both new requests and says one is safety-critical.
  await page.goto('/en/provider/dashboard');
  await expect(page.getByText('1 safety-critical')).toBeVisible({ timeout: 30_000 });

  // The list: the safety request first, nothing opened by itself.
  await page.goto('/en/provider/requests');
  const list = page.getByTestId('request-list');
  await expect(list.locator('a')).toHaveCount(2, { timeout: 30_000 });
  await expect(list.locator('a').first()).toHaveAttribute('href', new RegExp(`r=${urgent}`));
  await expect(list.locator('a').nth(1)).toHaveAttribute('href', new RegExp(`r=${plain}`));
  const status = async (id: string) => (await ok(page, 'GET', `/v1/orgs/${orgId}/provider/appointments/${id}`)).status as string;
  expect(await status(urgent)).not.toBe('provider_reviewing');

  // Opening it: the safety banner, and the request is now being reviewed.
  await list.locator('a').first().click();
  await page.waitForURL(new RegExp(`r=${urgent}`));
  const detail = page.getByTestId('request-detail');
  await expect(detail.getByText('Safety-critical request')).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => status(urgent), { timeout: 30_000 }).toBe('provider_reviewing');
  expect(await status(plain)).not.toBe('provider_reviewing');

  // Propose another time with a note the customer reads.
  const note = `Thursday is quieter ${Date.now() % 100_000}`;
  await detail.getByRole('button', { name: 'Propose time' }).click();
  await page.getByTestId('day-chips').getByRole('button').nth(2).click();
  await page.getByLabel('Time at the shop').fill('10:00');
  await page.getByLabel('Note to the customer (optional)').fill(note);
  await page.getByRole('button', { name: 'Send proposal' }).click();
  await expect.poll(() => status(urgent), { timeout: 30_000 }).toBe('alternative_proposed');
  // The page posts the note in a second call, after the proposal.
  await expect
    .poll(
      async () => {
        const r = (await ok(page, 'GET', `/v1/orgs/${orgId}/provider/appointments/${urgent}/notes?limit=20`)) as { items: Json[] };
        return r.items.map((n) => [n.body, n.note_type]);
      },
      { timeout: 30_000 },
    )
    .toContainEqual([note, 'customer_visible']);

  // It moved to the Proposed segment.
  await page.goto('/en/provider/requests?s=proposed');
  await expect(page.getByTestId('request-list').locator(`a[href*="r=${urgent}"]`)).toBeVisible({ timeout: 30_000 });
  await ctx.close();
});
