// PP9 E2E (strict): reviews in the business web. A customer reviews a closed visit (Path 1: CarPal's automatic checks
// publish it); the owner opens it from the inbox, takes an AI draft, edits it and publishes the reply. A second
// customer without a visit (Path 2) makes an approval request; the owner answers it in the Approvals tab.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { backendUp } from './account';
import { ok, okAttested, readyBusiness, signIn, type Json } from './portal';

test.beforeEach(async ({ request }) => {
  test.skip(!(await backendUp(request)), 'needs the backend (`pnpm int:env backend` in backend/)');
});

async function customerPage(browser: Browser, prefix: string): Promise<Page> {
  const customer = await (await browser.newContext()).newPage();
  await signIn(customer, '/en/provider', prefix);
  await customer.waitForURL(/\/en\/provider/, { timeout: 60_000 });
  return customer;
}

/** A visit of the customer at the shop, booked and closed through the API; returns its id. */
async function closedVisit(page: Page, customer: Page, orgId: string): Promise<string> {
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

test('Ch.9: a review answered with an edited AI draft, and an approval request answered', async ({ page, browser }) => {
  test.setTimeout(420_000);
  const orgId = await readyBusiness(page, 'Review Garage');
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/publish`);

  // Path 1: the visit's review, published by the automatic checks.
  const visitor = await customerPage(browser, 'rev');
  const visitId = await closedVisit(page, visitor, orgId);
  const said = 'The knock is gone and they explained the bill.';
  const review = await okAttested(visitor, 'review', 'POST', '/v1/reviews', {
    subject_organization_id: orgId,
    subject_type: 'provider',
    context_appointment_id: visitId,
    overall_rating: 4,
    body: said,
    content_locale: 'en',
  });
  expect(review).toMatchObject({ confirmation_path: 'visit_based' });
  const reviewId = review.id as string;
  await expect
    .poll(async () => (await ok(visitor, 'GET', `/v1/me/reviews/${reviewId}`)).status, { timeout: 120_000, intervals: [2_000] })
    .toBe('published');

  // P-REV-01: it waits in Needs reply; a star filter that does not match hides it.
  await page.goto('/en/provider/reviews');
  await expect(page.getByRole('heading', { level: 1, name: 'Reviews' })).toBeVisible({ timeout: 60_000 });
  const list = page.getByTestId('review-list');
  await expect(list.getByText(said)).toBeVisible({ timeout: 30_000 });
  await page.goto('/en/provider/reviews?stars=1');
  await expect(page.getByText(/No 1-star reviews/i)).toBeVisible({ timeout: 30_000 });

  // P-REV-02: the old address of one review opens it beside the list; the AI draft is edited, then published.
  await page.goto(`/en/provider/reviews/${reviewId}`);
  await page.waitForURL((u) => u.pathname === '/en/provider/reviews' && u.searchParams.get('r') === reviewId, { timeout: 30_000 });
  const detail = page.getByTestId('review-detail');
  await expect(detail.getByTestId('review-body')).toHaveText(said, { timeout: 30_000 });
  await detail.getByRole('button', { name: 'Friendly', exact: true }).click();
  const box = detail.getByRole('textbox');
  await expect(box).not.toHaveValue('', { timeout: 60_000 });
  const reply = `${await box.inputValue()} See you at the next service.`;
  await box.fill(reply);
  await detail.getByRole('button', { name: 'Publish reply' }).click();
  await expect(detail.getByText('Your reply is published under the review on your profile.')).toBeVisible({ timeout: 30_000 });
  await expect(detail.getByTestId('published-reply')).toContainText('See you at the next service.');
  const answered = await ok(page, 'GET', `/v1/orgs/${orgId}/reviews?limit=20`);
  const mine = (answered.items as { id: string; response: { body?: string } | null }[]).find((x) => x.id === reviewId);
  expect(JSON.stringify(mine?.response)).toContain('See you at the next service.');

  // P-REV-04: a review without a visit (Path 2) asks the business first.
  const stranger = await customerPage(browser, 'rev2');
  const second = await okAttested(stranger, 'review', 'POST', '/v1/reviews', {
    subject_organization_id: orgId,
    subject_type: 'provider',
    overall_rating: 2,
    body: 'The noise came back after a week.',
    content_locale: 'en',
  });
  expect(second).toMatchObject({ status: 'pending_approval', confirmation_path: 'approval_based' });
  await page.goto('/en/provider/reviews?t=approvals');
  await page.getByTestId('approval-list').getByRole('link').first().click();
  const approval = page.getByTestId('approval-detail');
  await expect(approval.getByText('Do you recognise this customer?')).toBeVisible({ timeout: 30_000 });
  // The business never sees the review's words at this step.
  await expect(page.getByText('The noise came back after a week.')).toHaveCount(0);
  await approval.getByRole('button', { name: 'Yes, this was our customer' }).click();
  await expect(approval.getByTestId('approval-done')).toContainText('A CarPal reviewer checks the review next.', { timeout: 30_000 });
  const again = await ok(page, 'GET', `/v1/orgs/${orgId}/review-approvals?limit=20`);
  expect(JSON.stringify(again)).not.toContain(second.id as string);
});
