// Provider plan PP5b (T3-T4): Neda's Ch.7 path on desktop against the live backend (strict mode for the acceptance
// run: README "Strict sign-in"). A customer's request is booked (through the API: check-in opens only near the booked
// time), then the owner works the job on the requests page: Car arrived, Start work, Awaiting parts with a note, Start
// work again, Ready for pickup, and Close job with the system, a part line with its number, labour and parts costs, a
// warranty, an invoice photo and an internal note. The visit ends completed, and the customer's car carries a service
// record with the part number, the costs and the warranty. The owner then keeps a private note about the customer and
// edits it (If-Match). Ch.5 (answering a request) is requests.spec.ts.
import { expect, test, type Page } from '@playwright/test';
import { backendUp } from './account';
import { jpeg, ok, readyBusiness, signIn, type Json } from './portal';

test.beforeEach(async ({ request }) => {
  test.skip(!(await backendUp(request)), 'needs the backend (`pnpm int:env backend` in backend/)');
});

type Node = { id: string; parent_id?: string | null };

test('Ch.7: a job from car arrived to closed, with parts and a private customer note', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const orgId = await readyBusiness(page, 'Job Garage');
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/publish`);
  const locationId = ((await ok(page, 'GET', `/v1/orgs/${orgId}/locations?limit=5`)) as { items: Json[] }).items[0]!.id as string;
  const system = ((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/service-categories?limit=5`)) as { items: Json[] }).items[0]!
    .taxonomy_node_id as string;

  // The customer files a request; the shop books it for half an hour from now (inside the check-in window).
  const ctx = await browser.newContext();
  const customer = await ctx.newPage();
  await signIn(customer, '/en/provider', 'job');
  await customer.waitForURL(/\/en\/provider/, { timeout: 60_000 });
  const models = ((await ok(customer, 'GET', '/v1/taxonomy/nodes?type=vehicle_model&limit=100')) as { items: Node[] }).items;
  const model = models.find((m) => m.parent_id)!;
  const vehicle = await ok(customer, 'POST', '/v1/me/vehicles', { brand_node_id: model.parent_id, model_node_id: model.id, year: 2016 });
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
    description: 'Grinding noise when braking',
    content_locale: 'en',
    urgency_level: 'medium',
    time_windows: [{ start_at: from.toISOString(), end_at: new Date(from.getTime() + 3 * 3_600_000).toISOString(), priority: 1 }],
    submit: true,
  });
  const id = appt.id as string;
  const start = new Date(Date.now() + 30 * 60_000);
  start.setSeconds(0, 0);
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/appointments/${id}/transitions`, {
    to: 'confirmed',
    confirmed_start_at: start.toISOString(),
    estimated_duration_minutes: 60,
  });
  const get = (p: Page) => ok(p, 'GET', `/v1/orgs/${orgId}/provider/appointments/${id}`);
  const status = async () => (await get(page)).status as string;

  // Upcoming: the job panel offers Car arrived.
  await page.goto(`/en/provider/requests?s=upcoming&r=${id}`);
  const panel = page.getByTestId('job-panel');
  const step = async (name: string, to: string) => {
    await panel.getByRole('button', { name, exact: true }).click();
    await expect.poll(status, { timeout: 30_000 }).toBe(to);
  };
  await step('Car arrived', 'checked_in');
  await step('Start work', 'in_progress');

  // Awaiting parts with a note for the customer; the parts search is shown but not yet on.
  await expect(page.getByTestId('parts-soon').getByRole('button', { name: 'Find parts' })).toBeDisabled({ timeout: 30_000 });
  await panel.getByRole('button', { name: 'Awaiting parts', exact: true }).click();
  await page.getByLabel('Note for the customer').fill('Front pads ordered');
  await page.getByTestId('job-sheet-submit').click();
  await expect.poll(status, { timeout: 30_000 }).toBe('awaiting_parts');
  await expect(page.getByTestId('parts-info')).toBeVisible({ timeout: 30_000 });
  await step('Start work', 'in_progress');
  await step('Ready for pickup', 'ready_for_pickup');

  // Close job: the form, then a completed visit with a service record and the internal note.
  await panel.getByRole('button', { name: 'Close job', exact: true }).click();
  const form = page.getByTestId('close-job');
  await expect(form.getByLabel(/Service category/)).not.toHaveValue('', { timeout: 30_000 });
  await form.getByLabel('Labour').fill('40');
  await form.getByLabel('Parts', { exact: true }).fill('25.50');
  await expect(form.getByTestId('close-total')).toContainText('65.5');
  await form.getByRole('button', { name: 'Add a part' }).click();
  await form.getByLabel('Part', { exact: true }).fill('Brake pads');
  await form.getByLabel('Part number').fill('BP-206-F');
  await form.getByLabel('Warranty note').fill('6 months');
  const internal = `Check rear drums ${Date.now() % 100_000}`;
  await form.getByLabel('Internal note').fill(internal);
  await form.locator('input[type=file]').setInputFiles({ name: 'invoice.jpg', mimeType: 'image/jpeg', buffer: await jpeg(page, 800, 600) });
  await form.getByTestId('close-submit').click();
  const closed = page.getByTestId('job-closed');
  await expect(closed).toBeVisible({ timeout: 60_000 });
  await expect(closed.getByText(/was not saved/)).toHaveCount(0);
  const done = await get(page);
  expect(done.status).toBe('completed');
  expect(done.service_record_id, JSON.stringify(done)).toBeTruthy();

  // The record on the customer's car: final_cost as its cost, the part with its number, the cost split and the warranty.
  const record = await ok(customer, 'GET', `/v1/me/vehicles/${vehicle.id as string}/service-records/${done.service_record_id as string}`);
  expect(record, JSON.stringify(record)).toMatchObject({
    appointment_id: id,
    cost: { amount: expect.stringMatching(/^65\.50?$/), currency: 'USD' },
    parts_used: [expect.objectContaining({ name: 'Brake pads', part_number: 'BP-206-F', quantity: 1 })],
    cost_breakdown: { labor: expect.stringMatching(/^40(\.0+)?$/), parts: expect.stringMatching(/^25\.50?$/) },
    warranty_note: '6 months',
  });
  const notes = ((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/appointments/${id}/notes?limit=20`)) as { items: Json[] }).items;
  expect(
    notes.some((n) => n.body === internal && n.note_type === 'internal'),
    JSON.stringify(notes),
  ).toBe(true);

  // A private note about the customer, kept by the shop.
  const about = `Prefers text messages ${Date.now() % 100_000}`;
  const box = page.getByTestId('customer-notes');
  await box.getByLabel('New note').fill(about);
  await box.getByTestId('customer-note-add').click();
  await expect(box.getByText(about)).toBeVisible({ timeout: 30_000 });
  const edited = `Prefers calls after 5 ${Date.now() % 100_000}`;
  await box.getByRole('button', { name: 'Edit' }).click();
  await box.getByLabel('Edit note').fill(edited);
  await box.getByTestId('customer-note-save').click();
  await expect(box.getByText(edited)).toBeVisible({ timeout: 30_000 });
  await expect(box.getByText(about)).toHaveCount(0);

  // The team box loaded its participants and, for the owner, the members to assign.
  const team = page.getByTestId('job-team');
  await expect(team.getByTestId('assign-form')).toBeVisible({ timeout: 30_000 });
  await expect(team.getByText(/could not be loaded/)).toHaveCount(0);
  await ctx.close();
});
