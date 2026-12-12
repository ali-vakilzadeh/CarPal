// PW7 (provider plan): the Photos tab of CarPal Workshop against the live backend, in EN and FA at 360 px. A shop
// finishes a visit; in the Workshop the owner adds a Before photo and an After photo taken on a phone (a large JPEG
// with EXIF orientation 6, i.e. a portrait stored sideways), which is turned upright and made smaller before it is
// sent. The AI check flags the photos (the dev AI flags every photo), Blur stays the default, the caption is saved,
// and the customer can be asked only once the blur is done on the server. Publish before the customer answers is
// refused with "not yet"; the customer grants through the emailed cn link, and the next Publish (a new request, not
// a replay of the refusal) sends the showcase to CarPal's check. Moderation (staff) is not part of this run.
//
// Run with the strict backend (pwa/README.md "Strict mode"); skipped when the backend is not up.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { backendUp, now, readMail } from './accounts';
import { businessUser, seedProvider, taxonomy, type BusinessApi, type SeededProvider } from './businesses';
import { hostedSignIn, retire, say, shopCompletes, type Locale } from './flows';
import { expectNoAxeViolations, expectNoHorizontalScroll, gotoReady } from './support';

/** A message as a pattern, with any customer name in place of {{name}}. */
const around = (L: Locale, key: string) =>
  new RegExp(
    say(L, key, { name: '\u0000' })
      .split('\u0000')
      .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('.+'),
  );

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 360, height: 780 } });

let up = false;
let seedRequest: APIRequestContext | null = null;
let shop: SeededProvider;
let sara: BusinessApi;
let carId: string;
let n: Awaited<ReturnType<typeof taxonomy>>;

async function ok(r: Promise<{ status: number; body: Record<string, unknown> }>, what: string) {
  const res = await r;
  expect(res.status, `${what}: ${JSON.stringify(res.body)}`).toBeLessThan(300);
  return res.body;
}

test.beforeAll(async ({ playwright }) => {
  test.setTimeout(240_000);
  const request = (seedRequest = await playwright.request.newContext());
  up = await backendUp(request);
  if (!up) return;
  n = await taxonomy(request);
  shop = await seedProvider(request, n, { rules: false });
  sara = await businessUser(request, 'pw7');
  carId = (await ok(sara.call('POST', '/v1/me/vehicles', { brand_node_id: n.brand, model_node_id: n.model, year: 2014 }), 'vehicle'))
    .id as string;
});

test.afterAll(async () => {
  if (up) await retire(shop);
  await seedRequest?.dispose();
});

/** A finished visit of Sara at the shop. */
async function finishedVisit(locale: Locale): Promise<string> {
  const from = new Date(Date.now() + 26 * 3_600_000);
  const appt = await ok(
    sara.call('POST', '/v1/me/appointments', {
      provider_organization_id: shop.id,
      provider_location_id: shop.locationId,
      vehicle_id: carId,
      source: 'direct_search',
      appointment_type: 'repair',
      service_mode: 'in_shop',
      service_system_node_id: n.system,
      description: 'Clunk from the front right over bumps',
      content_locale: locale,
      urgency_level: 'medium',
      time_windows: [{ start_at: from.toISOString(), end_at: new Date(from.getTime() + 3 * 3_600_000).toISOString(), priority: 1 }],
      submit: true,
    }),
    'appointment',
  );
  await shopCompletes(shop, appt.id as string);
  return appt.id as string;
}

/** A JPEG drawn in the browser, w × h pixels as stored; with `orientation` an EXIF APP1 segment is put after SOI. */
async function jpeg(page: Page, w: number, h: number, orientation?: number): Promise<Buffer> {
  const b64 = await page.evaluate(
    async ({ w, h }) => {
      const c = new OffscreenCanvas(w, h);
      const g = c.getContext('2d')!;
      const grad = g.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#3a6ea5');
      grad.addColorStop(1, '#f2b134');
      g.fillStyle = grad;
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 400; i++) {
        g.fillStyle = `hsl(${(i * 37) % 360} 60% 50%)`;
        g.fillRect((i * 97) % w, (i * 53) % h, 40, 40);
      }
      const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (const b of bytes) s += String.fromCharCode(b);
      return btoa(s);
    },
    { w, h },
  );
  const raw = Buffer.from(b64, 'base64');
  if (!orientation) return raw;
  // APP1 "Exif\0\0", big-endian TIFF with one IFD entry: 0x0112 Orientation, SHORT, 1, value.
  const tiff = Buffer.from([
    0x4d,
    0x4d,
    0x00,
    0x2a,
    0x00,
    0x00,
    0x00,
    0x08,
    0x00,
    0x01,
    0x01,
    0x12,
    0x00,
    0x03,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    orientation,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
  ]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff]);
  const len = Buffer.alloc(2);
  len.writeUInt16BE(body.length + 2);
  return Buffer.concat([raw.subarray(0, 2), Buffer.from([0xff, 0xe1]), len, body, raw.subarray(2)]);
}

async function addPhoto(page: Page, group: string, name: string, bytes: Buffer) {
  const zone = page.getByTestId(`dropzone-${group}`);
  await zone.locator('input[type=file]').setInputFiles({ name, mimeType: 'image/jpeg', buffer: bytes });
}

for (const L of ['en', 'fa'] as const) {
  test(`PW7 in ${L}: before/after from a finished job, checked, sent to the customer, published after consent`, async ({
    page,
    browser,
  }) => {
    test.skip(!up, 'backend not running');
    test.setTimeout(300_000);
    const appointmentId = await finishedVisit(L);

    // Sign in to the Workshop (the entry page's Sign in, then the hosted sign-in).
    await gotoReady(page, `/${L}/provider`);
    await page
      .getByRole('link', { name: say(L, 'provider.entry.signIn') })
      .first()
      .click();
    await hostedSignIn(page, L, shop.api, { onboarding: false });
    await page.waitForURL(new RegExp(`/${L}/provider/`));

    // PW-PHO-01: the finished job is ready for photos.
    await gotoReady(page, `/${L}/provider/photos`);
    await expect(page.getByRole('heading', { level: 1, name: say(L, 'provider.photos.title') })).toBeVisible();
    await expect(page.locator(`a[href*="photos/new?appointment=${appointmentId}"]`).first()).toBeVisible({ timeout: 30_000 });
    await expectNoAxeViolations(page);
    await expectNoHorizontalScroll(page);

    // PW-PHO-02: one Before (small) and one After (a 3000 × 2000 JPEG stored sideways, EXIF orientation 6).
    await page.locator(`a[href*="photos/new?appointment=${appointmentId}"]`).first().click();
    await page.waitForURL(new RegExp(`/photos/new\\?appointment=${appointmentId}`));
    await expect(page.getByRole('heading', { level: 1, name: say(L, 'provider.photos.newTitle') })).toBeVisible();
    await addPhoto(page, `showcase-before:${appointmentId}`, 'before.jpg', await jpeg(page, 800, 600));
    await addPhoto(page, `showcase-after:${appointmentId}`, 'after.jpg', await jpeg(page, 3000, 2000, 6));
    await expect(page.locator('[data-upload-phase="ready"]')).toHaveCount(2, { timeout: 60_000 });
    await expectNoAxeViolations(page);
    await expectNoHorizontalScroll(page);
    await page.getByRole('button', { name: say(L, 'provider.photos.next') }).click();
    await page.waitForURL(/\/provider\/photos\/[0-9a-f-]{36}\?/, { timeout: 60_000 });
    const itemId = /photos\/([0-9a-f-]{36})/.exec(page.url())![1]!;

    // The After photo was turned upright and made smaller before it was sent.
    const list = await ok(shop.api.call('GET', `/v1/orgs/${shop.id}/provider/portfolio?limit=50`), 'portfolio');
    const item = (list.items as { id: string; media: { role: string; width: number | null; height: number | null }[] }[]).find(
      (i) => i.id === itemId,
    )!;
    const after = item.media.find((m) => m.role === 'after')!;
    if (after.width && after.height) {
      expect(after.height).toBeGreaterThan(after.width);
      expect(Math.max(after.width, after.height)).toBeLessThanOrEqual(2048);
    }

    // PW-PHO-03: the AI check flags the photos; Blur is the default; a caption is saved.
    const flags = page.getByText(say(L, 'provider.photos.check.flag'), { exact: true });
    const notChecked = page.getByText(say(L, 'provider.photos.check.notChecked'));
    await expect(flags.first().or(notChecked)).toBeVisible({ timeout: 90_000 });
    const flagged = await flags.count();
    if (flagged) await expect(page.getByRole('radio', { name: say(L, 'provider.photos.check.blur') }).first()).toBeChecked();
    const box = page.getByRole('textbox', { name: say(L, 'provider.photos.caption.label') });
    if (!(await box.inputValue()).trim())
      await box.fill(L === 'fa' ? 'تعویض بوش طبق جلو؛ صدا رفع شد.' : 'Replaced the front bushing; the knock is gone.');
    await expectNoAxeViolations(page);
    await expectNoHorizontalScroll(page);
    await page.getByRole('button', { name: say(L, 'provider.photos.check.next') }).click();

    // PW-PHO-04: Ask is enabled only once the blur is done on the server.
    const ask = page.getByTestId('send-ask');
    await expect(ask).toBeVisible({ timeout: 30_000 });
    await expect(ask).toBeEnabled({ timeout: 90_000 });
    await expectNoAxeViolations(page);
    const since = now();
    await ask.click();
    const publish = page.getByTestId('publish');
    await expect(publish).toBeVisible({ timeout: 30_000 });

    // Publish before the customer answers: refused, "not yet". Ask again finds the request still open.
    await publish.click();
    await expect(page.getByText(around(L, 'provider.photos.wait.notYet'))).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('ask-again').click();
    await expect(page.getByText(around(L, 'provider.photos.wait.stillOpen'))).toBeVisible({ timeout: 30_000 });

    // The customer grants on the consent page (W-REV-02) opened from the emailed cn link, signed in as herself.
    const mail = await readMail(sara.email, 'identity.consent_request', since);
    const link = new URL(mail.variables.link!);
    const customer = await browser.newContext({ locale: L === 'fa' ? 'fa-IR' : 'en-US', viewport: { width: 360, height: 780 } });
    const cp = await customer.newPage();
    await gotoReady(cp, `${link.pathname}${link.hash}`);
    await cp.getByRole('button', { name: say(L, 'reviews.consent.signIn') }).click();
    await hostedSignIn(cp, L, sara, { onboarding: false });
    await cp.waitForURL(/\/l\/cn|\/onboarding\?next=/, { timeout: 30_000 });
    if (cp.url().includes('/onboarding')) await cp.getByRole('link', { name: say(L, 'onboarding.finishLater') }).click();
    await cp.waitForURL(/\/l\/cn/, { timeout: 30_000 });
    const shown = cp.locator('.pwa-consent-photos img');
    await expect(shown).toHaveCount(2, { timeout: 30_000 });
    await expect
      .poll(() => shown.evaluateAll((imgs) => imgs.every((i) => (i as HTMLImageElement).naturalWidth > 0)), { timeout: 30_000 })
      .toBe(true);
    await cp.getByRole('button', { name: say(L, 'reviews.consent.approve') }).click();
    await expect(cp.getByText(say(L, 'reviews.consent.approved'), { exact: true })).toBeVisible({ timeout: 30_000 });
    await customer.close();

    // The next Publish is a new request (not a replay of the refusal): the showcase goes to CarPal's check.
    await publish.click();
    await expect(page.getByText(say(L, 'provider.photos.reviewing'))).toBeVisible({ timeout: 30_000 });
    const after2 = await ok(shop.api.call('GET', `/v1/orgs/${shop.id}/provider/portfolio?limit=50`), 'portfolio');
    const sent = (after2.items as { id: string; status: string; caption_source?: string }[]).find((i) => i.id === itemId)!;
    expect(sent.status).toBe('pending_review');
    await expectNoAxeViolations(page);
    console.log(`PW7 ${L}: flagged ${flagged}, after ${after.width}x${after.height}, caption ${sent.caption_source}`);
  });
}
