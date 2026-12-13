// Provider plan PP8 (T1-T2): Reza's Ch.8 showcase path on desktop against the live backend (strict mode for the
// acceptance run: README "Strict sign-in"). A customer's visit is booked and closed through the API, then the owner
// works on the portfolio page: the closed visit is ready for photos, two Before and two After photos make a showcase,
// the photo check and caption follow, one photo is moved with the keyboard and its new pair is saved with the draft,
// the customer is asked, an early Publish is refused ("not yet"), the customer approves (through the API, as on the
// emailed consent page), and Publish sends the showcase to CarPal's check. Archive takes it out of the portfolio.
import { expect, test, type Page } from '@playwright/test';
import { backendUp, now, readMail } from './account';
import { jpeg, ok, readyBusiness, signIn, type Json } from './portal';

test.beforeEach(async ({ request }) => {
  test.skip(!(await backendUp(request)), 'needs the backend (`pnpm int:env backend` in backend/)');
});

type Node = { id: string; parent_id?: string | null };
type Media = { attachment_id: string; media_asset_id: string; role: string; pair_group_key: string | null; display_order: number };
type Item = { id: string; status: string; customer_consent_status: string; caption: string | null; media: Media[] };

async function addPhotos(page: Page, group: string, names: string[]) {
  const files = await Promise.all(names.map(async (name, i) => ({ name, mimeType: 'image/jpeg', buffer: await jpeg(page, 800 + i * 40, 600) })));
  await page.getByTestId(`dropzone-${group}`).locator('input[type=file]').setInputFiles(files);
}

test('Ch.8: a showcase from a closed visit, arranged, approved by the customer and sent to CarPal', async ({ page, browser }) => {
  test.setTimeout(420_000);
  const orgId = await readyBusiness(page, 'Showcase Garage');
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/publish`);
  const locationId = ((await ok(page, 'GET', `/v1/orgs/${orgId}/locations?limit=5`)) as { items: Json[] }).items[0]!.id as string;
  const system = ((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/service-categories?limit=5`)) as { items: Json[] }).items[0]!
    .taxonomy_node_id as string;

  // The customer's visit, booked and closed through the API (jobs.spec.ts covers closing in the UI).
  const ctx = await browser.newContext();
  const customer = await ctx.newPage();
  const customerEmail = await signIn(customer, '/en/provider', 'port');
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
    description: 'Knock from the front left wheel',
    content_locale: 'en',
    urgency_level: 'medium',
    time_windows: [{ start_at: from.toISOString(), end_at: new Date(from.getTime() + 3 * 3_600_000).toISOString(), priority: 1 }],
    submit: true,
  });
  const apptId = appt.id as string;
  const start = new Date(Date.now() + 30 * 60_000);
  start.setSeconds(0, 0);
  const transition = (body: Json) => ok(page, 'POST', `/v1/orgs/${orgId}/provider/appointments/${apptId}/transitions`, body);
  await transition({ to: 'confirmed', confirmed_start_at: start.toISOString(), estimated_duration_minutes: 60 });
  for (const to of ['checked_in', 'in_progress', 'ready_for_pickup']) await transition({ to });
  await transition({ to: 'completed', service_record: { service_system_node_id: system } });

  const list = async () => ((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/portfolio?limit=50`)) as { items: Item[] }).items;

  // P-PORT-01: the closed visit is ready for photos.
  await page.goto('/en/provider/portfolio');
  await expect(page.getByRole('heading', { level: 1, name: 'Portfolio' })).toBeVisible({ timeout: 60_000 });
  const ready = page.locator(`[data-testid="ready-job"][href*="new=${apptId}"]`);
  await expect(ready).toBeVisible({ timeout: 30_000 });
  await ready.click();

  // Two Before and two After photos make the showcase.
  const form = page.getByTestId('showcase-form');
  await expect(form).toBeVisible({ timeout: 30_000 });
  await addPhotos(page, `showcase-before:${apptId}`, ['before-1.jpg', 'before-2.jpg']);
  await addPhotos(page, `showcase-after:${apptId}`, ['after-1.jpg', 'after-2.jpg']);
  await expect(page.locator('[data-upload-phase="ready"]')).toHaveCount(4, { timeout: 90_000 });
  await page.getByTestId('showcase-next').click();
  await page.waitForURL(/[?&]i=[0-9a-f-]{36}/, { timeout: 60_000 });
  const itemId = /[?&]i=([0-9a-f-]{36})/.exec(page.url())![1]!;
  await expect(page.getByTestId('showcase-list').getByText(/Customer not asked yet/).first()).toBeVisible({ timeout: 30_000 });

  // P-PORT-02 Check: the AI check ends (flags or "not checked"); the caption is the shop's own.
  const editor = page.getByTestId('showcase-editor');
  const flags = editor.getByText('May show a number plate or a face', { exact: true });
  const notChecked = editor.getByText(/were not checked for number plates/);
  await expect(flags.first().or(notChecked.first())).toBeVisible({ timeout: 120_000 });
  const caption = editor.getByRole('textbox', { name: /What did you do\?/ });
  await caption.fill('Front left lower arm bushing replaced; the knock is gone.');

  // The second Before photo goes to After with the keyboard; Save draft sends the new pairs.
  const board = editor.getByTestId('photo-board');
  const before = (await list()).find((i) => i.id === itemId)!.media.filter((m) => m.role === 'before').sort((a, b) => a.display_order - b.display_order);
  const moved = before[1]!;
  const photo = board.locator(`[data-attachment="${moved.attachment_id}"]`);
  await photo.getByRole('button', { name: 'Move to After' }).focus();
  await page.keyboard.press('Enter');
  await expect(editor.getByText('Moved to After, place 3.')).toBeVisible();
  await editor.getByTestId('save-draft').click();
  await expect(editor.getByText('Draft saved.')).toBeVisible({ timeout: 60_000 });
  const saved = (await list()).find((i) => i.id === itemId)!;
  expect(saved.caption).toContain('the knock is gone');
  const movedNow = saved.media.find((m) => m.attachment_id === moved.attachment_id)!;
  expect(movedNow, JSON.stringify(saved.media)).toMatchObject({ role: 'after', pair_group_key: 'pair-3' });
  expect(saved.media.filter((m) => m.role === 'before')).toHaveLength(1);

  // One place up: the photo takes pair-2 while the one it passes still holds it (saved without a clash).
  await photo.getByRole('button', { name: 'Move earlier' }).focus();
  await page.keyboard.press('Enter');
  await expect(editor.getByText('Moved to After, place 2.')).toBeVisible();
  await expect(photo.getByRole('button', { name: 'Move earlier' })).toBeFocused();
  await editor.getByTestId('save-draft').click();
  await expect(editor.getByText('Draft saved.')).toBeVisible({ timeout: 60_000 });
  const after = (await list())
    .find((i) => i.id === itemId)!
    .media.filter((m) => m.role === 'after')
    .sort((a, b) => a.display_order - b.display_order);
  expect(after.map((m) => m.pair_group_key)).toEqual(['pair-1', 'pair-2', 'pair-3']);
  expect(after[1]!.attachment_id).toBe(moved.attachment_id);

  // Next, then Send: Ask is enabled once the blur is done on the server.
  await editor.getByTestId('check-next').click();
  const ask = editor.getByTestId('send-ask');
  await expect(ask).toBeEnabled({ timeout: 120_000 });
  const since = now();
  await ask.click();
  const publish = editor.getByTestId('publish');
  await expect(publish).toBeVisible({ timeout: 30_000 });
  await publish.click();
  await expect(editor.getByText(/has not approved yet/)).toBeVisible({ timeout: 30_000 });
  await expect(editor.getByTestId('ask-again')).toBeVisible();

  // The customer approves, as on the emailed consent page (W-REV-02 /l/cn#<token>).
  const link = new URL((await readMail(customerEmail, 'identity.consent_request', since)).variables.link!);
  const token = decodeURIComponent(link.hash.slice(1));
  await ok(customer, 'POST', '/v1/consent-requests/view', { token });
  const policy = await ok(customer, 'GET', '/v1/policies/showcase_publishing');
  await ok(customer, 'POST', '/v1/consent-requests/respond', { token, decision: 'grant', policy_version: policy.policy_version });
  await ctx.close();

  // Publish again: CarPal's check (pending_review).
  await publish.click();
  await expect(editor.getByText('CarPal is checking the showcase before it goes live.')).toBeVisible({ timeout: 30_000 });
  expect((await list()).find((i) => i.id === itemId)!.status).toBe('pending_review');

  // Archive takes it out of the portfolio.
  await editor.getByTestId('archive').click();
  await editor.getByTestId('archive-confirm').click();
  await page.waitForURL((u) => !u.searchParams.has('i'), { timeout: 30_000 });
  await expect.poll(async () => (await list()).find((i) => i.id === itemId)?.status, { timeout: 30_000 }).toBe('archived');
  await expect(page.getByTestId('showcase-list').locator(`a[href*="i=${itemId}"]`)).toHaveCount(0);
});
