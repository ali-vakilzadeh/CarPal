// Provider plan PP3: a new owner creates a business in the Web UI against the live backend (strict mode for the
// acceptance run: README "Strict sign-in"). Step 1 creates the business, the wizard moves to the location step and
// the business becomes the active one; leaving and coming back resumes where the owner left. The map needs WebGL:
// when the headless browser has none, the step shows its no-map notice and the test checks the resume without a pin.
import { expect, test, type Page } from '@playwright/test';
import { backendUp, createUser, mailedCode, now } from './account';

test.beforeEach(async ({ request }) => {
  test.skip(!(await backendUp(request)), 'needs the backend (`pnpm int:env backend` in backend/)');
});
// Sign-up and sign-in solve proofs of work in strict mode. This file's tests run one after the other (less load while
// the map is dragged; the drag is also tried twice).
test.describe.configure({ mode: 'default', timeout: 180_000 });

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
    const pinSet = page.getByText('The pin is set');
    for (let attempt = 0; attempt < 2 && !(await pinSet.isVisible()); attempt++) {
      const x = box.x + box.width / 3;
      const y = box.y + box.height * (0.6 - attempt * 0.2);
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let k = 1; k <= 20; k++) await page.mouse.move(x + 3 * k, y + 2 * k);
      await page.mouse.up();
      await pinSet.waitFor({ timeout: 10_000 }).catch(() => undefined);
    }
    await expect(pinSet).toBeVisible();
    await page.getByLabel('Street and number').fill('Valiasr Street 12');
    await page.getByLabel('City').fill('Tehran');
    await page.getByRole('button', { name: 'Save and continue' }).click();
    const far = page.getByRole('button', { name: 'Save anyway' });
    const services = page.getByRole('heading', { name: 'What do you repair?' });
    await expect(far.or(services).first()).toBeVisible({ timeout: 30_000 });
    if (await far.isVisible()) await far.click();
    await expect(services).toBeVisible({ timeout: 30_000 });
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

type Json = Record<string, unknown>;

/** A call through the BFF from the signed-in page (the CSRF token on state changes, a fresh idempotency key). */
async function bff(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; body: Json }> {
  return page.evaluate(
    async ({ method, path, body }) => {
      const headers: Record<string, string> = { accept: 'application/json' };
      if (method !== 'GET') {
        const csrf = (await (await fetch('/bff/csrf', { headers: { accept: 'application/json' } })).json()) as { csrf_token: string };
        headers['x-csrf-token'] = csrf.csrf_token;
        headers['idempotency-key'] = crypto.randomUUID();
        if (body !== undefined) headers['content-type'] = 'application/json';
      }
      const res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
    },
    { method, path, body },
  );
}

async function ok(page: Page, method: string, path: string, body?: unknown): Promise<Json> {
  const r = await bff(page, method, path, body);
  expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300);
  return r.body;
}

/** A JPEG drawn in the browser. */
async function jpeg(page: Page, w: number, h: number): Promise<Buffer> {
  const b64 = await page.evaluate(
    async ({ w, h }) => {
      const c = new OffscreenCanvas(w, h);
      const g = c.getContext('2d')!;
      for (let i = 0; i < 200; i++) {
        g.fillStyle = `hsl(${(i * 37) % 360} 60% 50%)`;
        g.fillRect((i * 97) % w, (i * 53) % h, 40, 40);
      }
      const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer());
      let s = '';
      for (const b of bytes) s += String.fromCharCode(b);
      return btoa(s);
    },
    { w, h },
  );
  return Buffer.from(b64, 'base64');
}

test('steps 5 and 6: a private photo job, then hours that become availability rules @pilot', async ({ page }) => {
  await signIn(page, '/en/provider/start');
  await page.waitForURL(/\/en\/provider\/start/, { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Start your business' })).toBeVisible({ timeout: 30_000 });

  // Step 1 in the UI; the location, a service and a brand through the BFF (step 2 and steps 3-4 have their own tests).
  await page.getByLabel('Business name').fill(`Onb Photos ${Date.now() % 100_000}`);
  await page.getByLabel('Business phone').fill('0912 345 6789');
  await page.getByLabel('I accept the CarPal terms for my business.').check();
  await page.getByRole('button', { name: 'Create the business' }).click();
  await page.waitForURL(/step=location/, { timeout: 60_000 });
  const memberships = (await ok(page, 'GET', '/v1/me/memberships')) as {
    items: { role: string; organization: { id: string; status: string } | null }[];
  };
  const orgId = memberships.items.find((m) => m.role === 'provider_owner' && m.organization?.status === 'draft')!.organization!.id;
  const location = await ok(page, 'POST', `/v1/orgs/${orgId}/locations`, {
    name: 'Main workshop',
    address_line_1: '14 Sattarkhan Street',
    city: 'Tehran',
    country: 'IR',
    pin: { lat: 35.7, lng: 51.38 },
    public_address_visibility: 'exact',
    timezone: 'Asia/Tehran',
    is_primary: true,
  });
  const nodes = async (type: string) =>
    ((await ok(page, 'GET', `/v1/taxonomy/nodes?type=${type}&limit=5`)) as { items: { id: string }[] }).items;
  const [system] = await nodes('service_system');
  const [brand] = await nodes('vehicle_brand');
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/service-categories`, {
    taxonomy_node_id: system!.id,
    experience_level: 'specialist',
    visibility: 'public',
  });
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/coverage`, { items: [{ brand_node_id: brand!.id, coverage_level: 'specialist' }] });

  // Step 5: one job with a Before and an After photo.
  await page.goto('/en/provider/start?step=portfolio');
  await expect(page.getByText('Add a job')).toBeVisible({ timeout: 30_000 });
  await page.getByLabel('Title').fill('Brake pads and discs');
  const service = page.getByLabel('Service');
  await expect(service.locator('option')).not.toHaveCount(1, { timeout: 30_000 });
  await service.selectOption({ index: 1 });
  const photo = await jpeg(page, 800, 600);
  for (const [group, name] of [
    [`onboarding-before:${orgId}`, 'before.jpg'],
    [`onboarding-after:${orgId}`, 'after.jpg'],
  ] as const)
    await page.getByTestId(`dropzone-${group}`).locator('input[type=file]').setInputFiles({ name, mimeType: 'image/jpeg', buffer: photo });
  await page.getByRole('button', { name: 'Save this job' }).click();
  await expect(page.getByText('“Brake pads and discs” is saved.')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Private', { exact: true })).toBeVisible();
  await expect(page.getByText('2 photos')).toBeVisible();

  // The job is a private draft with both photos; nothing was published.
  const jobs = (await ok(page, 'GET', `/v1/orgs/${orgId}/provider/portfolio?limit=10`)) as {
    items: { title: string; status: string; visibility: string; media?: unknown[] }[];
  };
  expect(jobs.items).toHaveLength(1);
  expect(jobs.items[0]).toMatchObject({ title: 'Brake pads and discs', status: 'draft', visibility: 'private' });

  // Step 6: the usual week (Friday closed), one appointment at a time.
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await page.waitForURL(/step=hours/, { timeout: 30_000 });
  await expect(page.getByText('Days and hours')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await page.waitForURL(/step=verification/, { timeout: 60_000 });

  const rules = async () =>
    (
      (await ok(page, 'GET', `/v1/orgs/${orgId}/provider/availability-rules?location_id=${location.id as string}&limit=50`)) as {
        items: { day_of_week: number; status?: string; end_time: string; max_concurrent_appointments: number }[];
      }
    ).items.filter((r) => r.status !== 'inactive');
  const first = await rules();
  expect(first.map((r) => r.day_of_week).sort()).toEqual([0, 1, 2, 3, 4, 6]);
  const locs = (await ok(page, 'GET', `/v1/orgs/${orgId}/locations`)) as { items: { id: string; hours?: { weekly?: unknown[] } }[] };
  expect(locs.items.find((l) => l.id === location.id)?.hours?.weekly).toHaveLength(6);

  // Saving again with Saturday closed changes one rule and adds none.
  await page.goto('/en/provider/start?step=hours');
  await expect(page.getByText('Days and hours')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('day-6').getByRole('checkbox').uncheck();
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await page.waitForURL(/step=verification/, { timeout: 60_000 });
  expect((await rules()).map((r) => r.day_of_week).sort()).toEqual([0, 1, 2, 3, 4]);
  const weekly = async () =>
    ((await ok(page, 'GET', `/v1/orgs/${orgId}/locations`)) as { items: { id: string; hours?: { weekly?: unknown[] } }[] }).items.find(
      (l) => l.id === location.id,
    )?.hours?.weekly;
  expect(await weekly()).toHaveLength(5);

  // Two appointments at a time needs the plan's capacity tools: either the plan has them, or the save is refused,
  // nothing changes, and "Save with one at a time" saves the week.
  await page.goto('/en/provider/start?step=hours');
  await expect(page.getByText('Days and hours')).toBeVisible({ timeout: 30_000 });
  await page.getByLabel('Appointments at the same time').fill('2');
  await page.getByRole('button', { name: 'Save and continue' }).click();
  const simple = page.getByRole('button', { name: 'Save with one at a time' });
  await expect.poll(async () => (await simple.isVisible()) || /step=verification/.test(page.url()), { timeout: 60_000 }).toBe(true);
  if (await simple.isVisible()) {
    expect((await rules()).every((r) => r.max_concurrent_appointments === 1)).toBe(true);
    await simple.click();
    await page.waitForURL(/step=verification/, { timeout: 60_000 });
    expect((await rules()).every((r) => r.max_concurrent_appointments === 1)).toBe(true);
  } else {
    await page.waitForURL(/step=verification/, { timeout: 60_000 });
    expect((await rules()).every((r) => r.max_concurrent_appointments === 2)).toBe(true);
  }
  expect((await rules()).map((r) => r.day_of_week).sort()).toEqual([0, 1, 2, 3, 4]);
});

test('steps 3 and 4: repairs and brands become self-declared capabilities and coverage, then step 5 @pilot', async ({ page }) => {
  await signIn(page, '/en/provider/start');
  await page.waitForURL(/\/en\/provider\/start/, { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Start your business' })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel('Business name').fill(`Onb Repairs ${Date.now() % 100_000}`);
  await page.getByLabel('Business phone').fill('0912 345 6789');
  await page.getByLabel('I accept the CarPal terms for my business.').check();
  await page.getByRole('button', { name: 'Create the business' }).click();
  await page.waitForURL(/step=location/, { timeout: 60_000 });
  const memberships = (await ok(page, 'GET', '/v1/me/memberships')) as {
    items: { role: string; organization: { id: string; status: string } | null }[];
  };
  const orgId = memberships.items.find((m) => m.role === 'provider_owner' && m.organization?.status === 'draft')!.organization!.id;
  // Step 2 through the BFF (it has its own test).
  await ok(page, 'POST', `/v1/orgs/${orgId}/locations`, {
    name: 'Main workshop',
    address_line_1: '14 Sattarkhan Street',
    city: 'Tehran',
    country: 'IR',
    pin: { lat: 35.7, lng: 51.38 },
    public_address_visibility: 'exact',
    timezone: 'Asia/Tehran',
    is_primary: true,
  });

  // Step 3: a repair at "Advanced", and one of its single jobs when it has any.
  await page.goto('/en/provider/start?step=services');
  await expect(page.getByRole('heading', { name: 'What do you repair?' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page.getByText('Choose at least one kind of repair.')).toBeVisible();
  await page.getByRole('group', { name: 'Repairs' }).getByRole('button').first().click();
  const chosen = page.getByRole('list', { name: 'Repairs you chose' });
  await chosen.getByRole('button', { name: 'Advanced' }).click();
  await chosen.getByRole('button', { name: 'Add single jobs' }).click();
  const tasks = chosen.getByRole('group', { name: 'Single jobs (optional)' }).getByRole('button');
  const noTasks = chosen.getByText('This repair has no single jobs to choose.');
  await expect(tasks.first().or(noTasks)).toBeVisible({ timeout: 30_000 });
  const withTask = !(await noTasks.isVisible());
  if (withTask) await tasks.first().click();
  await page.getByRole('button', { name: 'Save and continue' }).click();

  // Step 4: a brand, and one of its models when it has any.
  await page.waitForURL(/step=brands/, { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Which brands do you work on?' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('group', { name: 'Car brands' }).getByRole('button').first().click();
  const brands = page.getByRole('list', { name: 'Brands you chose' });
  await brands.getByRole('button', { name: 'Choose models' }).click();
  const models = brands.getByRole('group', { name: 'Models (optional)' }).getByRole('button');
  const noModels = brands.getByText('This brand has no models to choose.');
  await expect(models.first().or(noModels)).toBeVisible({ timeout: 30_000 });
  const withModel = !(await noModels.isVisible());
  if (withModel) await models.first().click();
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await page.waitForURL(/step=portfolio/, { timeout: 60_000 });
  await expect(page.getByText('Add a job')).toBeVisible({ timeout: 30_000 });

  // What the owner declared is self-declared and active: "Offered", confidence 0 (acceptance).
  const caps = ((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/capabilities?limit=50`)) as { items: Json[] }).items;
  expect(caps).toHaveLength(withTask ? 2 : 1);
  for (const c of caps)
    expect(c).toMatchObject({ source: 'self_declared', status: 'active', confidence_level: 'self_declared', experience_level: 'advanced' });
  const cats = ((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/service-categories?limit=50`)) as { items: Json[] }).items;
  expect(cats).toEqual([expect.objectContaining({ experience_level: 'advanced', status: 'active' })]);
  const cov = ((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/coverage?limit=50`)) as { items: Json[] }).items;
  // Only the most specific choice is written: the model when one was chosen, else the whole brand.
  expect(cov).toHaveLength(1);
  expect(cov[0]).toMatchObject({ status: 'active', coverage_level: 'standard' });
  expect(!!cov[0]!.model_node_id).toBe(withModel);

  // Back on step 3, the saved repair stays chosen and greyed, labelled "Offered".
  await page.goto('/en/provider/start?step=services');
  await expect(page.getByRole('list', { name: 'Repairs you chose' }).getByText('Offered').first()).toBeVisible({ timeout: 30_000 });
});

/** A draft business with a place, a repair and a brand: what publishing needs (steps 1-4 have their own tests). */
async function readyBusiness(page: Page, name: string): Promise<string> {
  await signIn(page, '/en/provider/start');
  await page.waitForURL(/\/en\/provider\/start/, { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Start your business' })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel('Business name').fill(`${name} ${Date.now() % 100_000}`);
  await page.getByLabel('Business phone').fill('0912 345 6789');
  await page.getByLabel('I accept the CarPal terms for my business.').check();
  await page.getByRole('button', { name: 'Create the business' }).click();
  await page.waitForURL(/step=location/, { timeout: 60_000 });
  const memberships = (await ok(page, 'GET', '/v1/me/memberships')) as {
    items: { role: string; organization: { id: string; status: string } | null }[];
  };
  const orgId = memberships.items.find((m) => m.role === 'provider_owner' && m.organization?.status === 'draft')!.organization!.id;
  await ok(page, 'POST', `/v1/orgs/${orgId}/locations`, {
    name: 'Main workshop',
    address_line_1: '14 Sattarkhan Street',
    city: 'Tehran',
    country: 'IR',
    pin: { lat: 35.7, lng: 51.38 },
    public_address_visibility: 'exact',
    timezone: 'Asia/Tehran',
    is_primary: true,
  });
  const nodes = async (type: string) =>
    ((await ok(page, 'GET', `/v1/taxonomy/nodes?type=${type}&limit=5`)) as { items: { id: string }[] }).items;
  const [system] = await nodes('service_system');
  const [brand] = await nodes('vehicle_brand');
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/service-categories`, {
    taxonomy_node_id: system!.id,
    experience_level: 'specialist',
    visibility: 'public',
  });
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/coverage`, { items: [{ brand_node_id: brand!.id, coverage_level: 'specialist' }] });
  // A private job from step 5: it must stay private when the profile goes live.
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/portfolio`, {
    title: 'Brake pads',
    content_locale: 'en',
    service_system_node_id: system!.id,
    visibility: 'private',
  });
  return orgId;
}

test('steps 7 and 8: no licence, then publish; private jobs stay private (acceptance) @pilot', async ({ page }) => {
  const orgId = await readyBusiness(page, 'Onb Publish');

  // Step 7 without a licence goes on and sends nothing.
  await page.goto('/en/provider/start?step=verification');
  await expect(page.getByText('You can publish while CarPal checks')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await page.waitForURL(/step=preview/, { timeout: 60_000 });
  expect(((await ok(page, 'GET', `/v1/orgs/${orgId}/verifications?limit=50`)) as { items: unknown[] }).items).toHaveLength(0);

  // Step 8: the preview, then Publish.
  await expect(page.getByTestId('preview')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('preview').getByText('Verification pending')).toBeVisible();
  await page.getByRole('button', { name: 'Publish my business' }).click();
  await expect(page.getByTestId('published')).toBeVisible({ timeout: 60_000 });

  const profile = (await ok(page, 'GET', `/v1/orgs/${orgId}/provider/profile`)) as { public_status: string };
  expect(profile.public_status).toBe('published');
  const org = (await ok(page, 'GET', `/v1/orgs/${orgId}`)) as { slug: string | null; status: string };
  expect(org.slug).toBeTruthy();
  const pub = await bff(page, 'GET', `/v1/public/orgs/${org.slug!}`);
  expect(pub.status).toBe(200);
  // Only consented jobs become public: the private job is not in the public portfolio.
  const own = ((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/portfolio?limit=10`)) as { items: Json[] }).items;
  expect(own).toEqual([expect.objectContaining({ visibility: 'private' })]);
  const shown = await bff(page, 'GET', `/v1/public/orgs/${orgId}/portfolio`);
  expect(shown.status).toBe(200);
  expect((shown.body as { items: unknown[] }).items).toHaveLength(0);

  // The set-up is finished.
  const flows = (await ok(page, 'GET', '/v1/me/onboarding')) as { items: { flow_type: string; status: string }[] };
  expect(flows.items.find((f) => f.flow_type === 'provider')?.status).toBe('completed');

  // The owner leaves the wizard for the dashboard, and the now active business is not sent back to the set-up.
  await page.getByTestId('published').getByRole('button', { name: 'Go to the dashboard' }).click();
  await page.waitForURL(/\/en\/provider\/dashboard/, { timeout: 60_000 });
  await expect(page).not.toHaveURL(/\/start/);
});

test('step 7: a licence upload waits for CarPal’s check @pilot', async ({ page }) => {
  const orgId = await readyBusiness(page, 'Onb Licence');
  await page.goto('/en/provider/start?step=verification');
  await expect(page.getByText('You can publish while CarPal checks')).toBeVisible({ timeout: 30_000 });
  await page
    .getByTestId(`dropzone-verification:${orgId}`)
    .locator('input[type=file]')
    .setInputFiles({ name: 'licence.jpg', mimeType: 'image/jpeg', buffer: await jpeg(page, 1200, 900) });
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await page.waitForURL(/step=preview/, { timeout: 90_000 });
  const rows = ((await ok(page, 'GET', `/v1/orgs/${orgId}/verifications?limit=50`)) as { items: Json[] }).items;
  expect(rows).toEqual([expect.objectContaining({ verification_type: 'business_identity', status: 'pending' })]);
  await page.goto('/en/provider/start?step=verification');
  await expect(page.getByText('Your licence is being checked')).toBeVisible({ timeout: 30_000 });
});
