// Shared helpers of the business web E2E (PP5): sign-in with a mailed code, calls through the BFF from a signed-in
// page, and a business ready to publish. Moved from onboarding.spec.ts so requests.spec.ts can use them too.
import { createHash } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { createUser, mailedCode, now } from './account';

/** Signs a new user in through the hosted sign-in, starting at `path`; returns the email. */
export async function signIn(page: Page, path: string, prefix = 'onb') {
  const email = await createUser(prefix);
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

export type Json = Record<string, unknown>;

/** A call through the BFF from the signed-in page (the CSRF token on state changes, a fresh idempotency key). */
export async function bff(
  page: Page,
  method: string,
  path: string,
  body?: unknown,
  extra: Record<string, string> = {},
): Promise<{ status: number; body: Json }> {
  return page.evaluate(
    async ({ method, path, body, extra }) => {
      const headers: Record<string, string> = { accept: 'application/json', ...extra };
      if (method !== 'GET') {
        const csrf = (await (await fetch('/bff/csrf', { headers: { accept: 'application/json' } })).json()) as { csrf_token: string };
        headers['x-csrf-token'] = csrf.csrf_token;
        headers['idempotency-key'] = crypto.randomUUID();
        if (body !== undefined) headers['content-type'] = 'application/json';
      }
      const res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
    },
    { method, path, body, extra },
  );
}

const zeroBits = (h: Buffer) => {
  let n = 0;
  for (const byte of h) {
    if (byte === 0) {
      n += 8;
      continue;
    }
    return n + Math.clz32(byte) - 24;
  }
  return n;
};

/** A proof of work for an attested operation (strict mode), solved here from a challenge the page asks for. */
async function powFor(page: Page, purpose: string): Promise<string> {
  const c = await page.evaluate(async (purpose) => {
    const res = await fetch('/id/oauth/challenge', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ purpose }),
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  }, purpose);
  expect(c.status, `pow challenge: ${JSON.stringify(c.body)}`).toBeLessThan(300);
  const { challenge_id, prefix, difficulty_bits } = c.body as { challenge_id: string; prefix: string; difficulty_bits: number };
  for (let i = 0; ; i++) {
    if (
      zeroBits(
        createHash('sha256')
          .update(prefix + i)
          .digest(),
      ) >= difficulty_bits
    )
      return `${challenge_id}.${i}`;
    if (i % 20_000 === 0) await new Promise<void>((r) => setImmediate(r));
  }
}

/** `ok` for an attested operation: repeated with a proof of work when the server asks for one. */
export async function okAttested(page: Page, purpose: string, method: string, path: string, body?: unknown): Promise<Json> {
  let r = await bff(page, method, path, body);
  if (r.status === 403 && r.body.code === 'ATTESTATION_REQUIRED')
    r = await bff(page, method, path, body, { 'carpal-pow': await powFor(page, purpose) });
  expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300);
  return r.body;
}

export async function ok(page: Page, method: string, path: string, body?: unknown): Promise<Json> {
  const r = await bff(page, method, path, body);
  expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300);
  return r.body;
}

/** A draft business with a place, a repair and a brand: what publishing needs (steps 1-4 have their own tests). */
export async function readyBusiness(page: Page, name: string): Promise<string> {
  await signIn(page, '/en/provider/start');
  await page.waitForURL(/\/en\/provider\/start/, { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Start your business' })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel('Business name').fill(`${name} ${Date.now() % 100_000}`);
  await page.getByLabel('Business phone').fill('0912 345 6789');
  // The account's e-mail arrives after the form does; a click before it is refused as an empty address.
  await expect(page.getByLabel('Business e-mail')).toHaveValue(/@/, { timeout: 30_000 });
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

/** A visit of the customer at the shop, booked and closed through the API; returns its id. */
export async function closedVisit(page: Page, customer: Page, orgId: string): Promise<string> {
  const locationId = ((await ok(page, 'GET', `/v1/orgs/${orgId}/locations?limit=5`)) as { items: Json[] }).items[0]!.id as string;
  const system = ((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/service-categories?limit=5`)) as { items: Json[] }).items[0]!
    .taxonomy_node_id as string;
  const models = ((await ok(customer, 'GET', '/v1/taxonomy/nodes?type=vehicle_model&limit=100')) as { items: Json[] }).items;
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
  const start = new Date(Date.now() + 30 * 60_000);
  start.setSeconds(0, 0);
  const transition = (body: Json) => ok(page, 'POST', `/v1/orgs/${orgId}/provider/appointments/${appt.id as string}/transitions`, body);
  await transition({ to: 'confirmed', confirmed_start_at: start.toISOString(), estimated_duration_minutes: 60 });
  for (const to of ['checked_in', 'in_progress', 'ready_for_pickup']) await transition({ to });
  await transition({ to: 'completed', service_record: { service_system_node_id: system } });
  return appt.id as string;
}

/** A JPEG drawn in the browser. */
export async function jpeg(page: Page, w: number, h: number): Promise<Buffer> {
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
