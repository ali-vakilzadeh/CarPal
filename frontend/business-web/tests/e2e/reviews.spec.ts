// PP9 E2E (strict): reviews in the business web. A customer reviews a closed visit (Path 1: CarPal's automatic checks
// publish it); the owner opens it from the inbox, takes an AI draft, edits it and publishes the reply. A second
// customer without a visit (Path 2) makes an approval request; the owner answers it in the Approvals tab.
// PP10: a no leads to its dispute; a published review is flagged, followed and withdrawn; the AI summary; an invitation
// is cancelled. A past customer invited for a logged job (sent through the API: sending from the page waits for PX1)
// reviews without the business being asked again.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { backendUp, now, readMail } from './account';
import { bff, ok, okAttested, readyBusiness, signIn, type Json } from './portal';

test.beforeEach(async ({ request }) => {
  test.skip(!(await backendUp(request)), 'needs the backend (`pnpm int:env backend` in backend/)');
});

async function customer(browser: Browser, prefix: string): Promise<{ page: Page; email: string }> {
  const page = await (await browser.newContext()).newPage();
  const email = await signIn(page, '/en/provider', prefix);
  await page.waitForURL(/\/en\/provider/, { timeout: 60_000 });
  return { page, email };
}

const customerPage = async (browser: Browser, prefix: string) => (await customer(browser, prefix)).page;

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

test('PP10: a refused approval, a flagged review, the AI summary and an invitation', async ({ page, browser }) => {
  test.setTimeout(420_000);
  const orgId = await readyBusiness(page, 'Mediation Garage');
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/publish`);

  // CarPal invites the customer of the finished visit by itself; the owner cancels that invitation.
  const visitor = await customerPage(browser, 'flag');
  const visitId = await closedVisit(page, visitor, orgId);
  await expect
    .poll(async () => ((await ok(page, 'GET', `/v1/orgs/${orgId}/review-invitations?limit=20`)) as { items: Json[] }).items.length, {
      timeout: 60_000,
    })
    .toBe(1);
  await page.goto('/en/provider/reviews?t=invitations');
  const invitations = page.getByTestId('invitation-list');
  await invitations.getByRole('button', { name: 'Cancel invitation' }).click({ timeout: 60_000 });
  await invitations.getByRole('button', { name: 'Yes, cancel it' }).click();
  await expect(invitations.getByText('Cancelled')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Cancel invitation' })).toHaveCount(0);

  const said = 'They lost my wheel cap and said nothing.';
  const review = await okAttested(visitor, 'review', 'POST', '/v1/reviews', {
    subject_organization_id: orgId,
    subject_type: 'provider',
    context_appointment_id: visitId,
    overall_rating: 2,
    body: said,
    content_locale: 'en',
  });
  const reviewId = review.id as string;
  await expect
    .poll(async () => (await ok(visitor, 'GET', `/v1/me/reviews/${reviewId}`)).status, { timeout: 120_000, intervals: [2_000] })
    .toBe('published');

  // Flag it: the dispute opens from the review, takes a message and is withdrawn; the review stays published meanwhile.
  await page.goto(`/en/provider/reviews?f=all&r=${reviewId}`);
  await page.getByRole('button', { name: 'Flag or request mediation' }).click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Wrong facts' }).click();
  await dialog.getByLabel('Your reason').fill('The wheel cap was already missing at check-in.');
  await dialog.getByRole('button', { name: 'Send to CarPal' }).click();
  await expect(page.getByText('Sent to CarPal. You can follow it and add evidence under Disputes.')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('link', { name: 'Open the dispute' }).click();
  const dispute = page.getByTestId('dispute-detail');
  await expect(dispute.getByText('The wheel cap was already missing at check-in.')).toBeVisible({ timeout: 30_000 });
  await dispute.getByLabel('Your message').fill('The check-in photos show it.');
  await dispute.getByRole('button', { name: 'Send message' }).click();
  await expect(dispute.getByText('Message sent.')).toBeVisible({ timeout: 30_000 });
  await expect(dispute.getByTestId('dispute-messages')).toContainText('The check-in photos show it.', { timeout: 30_000 });
  expect((await ok(visitor, 'GET', `/v1/me/reviews/${reviewId}`)).status).toBe('published');
  await dispute.getByRole('button', { name: 'Withdraw this request' }).click();
  await dispute.getByRole('button', { name: 'Yes, withdraw' }).click();
  await expect(dispute.getByText('The request was taken back.')).toBeVisible({ timeout: 30_000 });

  // A no to an approval request opens a dispute whose review stays hidden.
  const stranger = await customerPage(browser, 'flag2');
  const hidden = 'I was never there but I am angry.';
  await okAttested(stranger, 'review', 'POST', '/v1/reviews', {
    subject_organization_id: orgId,
    subject_type: 'provider',
    overall_rating: 1,
    body: hidden,
    content_locale: 'en',
  });
  await page.goto('/en/provider/reviews?t=approvals');
  await page.getByTestId('approval-list').getByRole('link').first().click({ timeout: 60_000 });
  await page
    .getByTestId('approval-detail')
    .getByRole('button', { name: /^I don't recognise/ })
    .click();
  await page.getByRole('link', { name: 'Follow this under Disputes' }).click({ timeout: 30_000 });
  await page
    .getByTestId('dispute-list')
    .getByRole('link', { name: /Not our customer/ })
    .click({ timeout: 30_000 });
  await expect(dispute.getByText(/The review itself stays hidden/)).toBeVisible({ timeout: 30_000 });
  await expect(dispute.getByRole('button', { name: 'Withdraw this request' })).toHaveCount(0);
  await expect(page.getByText(hidden)).toHaveCount(0);

  // P-REV-03: the summary of the published review needs the business's consent, which the create form leaves optional.
  await page.goto('/en/provider/reviews?t=summary');
  await page.getByRole('button', { name: 'Make the summary' }).click({ timeout: 60_000 });
  await expect(page.getByText('This business has not agreed yet to AI using its data')).toBeVisible({ timeout: 30_000 });
  const policy = await ok(page, 'GET', '/v1/policies/provider_analytics_ai_use');
  await ok(page, 'POST', `/v1/orgs/${orgId}/consents`, {
    consent_type: 'provider_analytics_ai_use',
    policy_version: policy.policy_version,
  });
  // With the consent the plan decides: a new business has no advanced_analytics_enabled (provider_pro has it).
  await page.getByRole('button', { name: 'Make the summary' }).click();
  await expect(page.getByText('The review summary is not part of your plan.')).toBeVisible({ timeout: 30_000 });
});

test('PP10 acceptance: an invited past customer reviews without a second question to the business', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const orgId = await readyBusiness(page, 'Invite Garage');
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/publish`);
  const system = ((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/service-categories?limit=5`)) as { items: Json[] }).items[0]!
    .taxonomy_node_id as string;
  const job = await ok(page, 'POST', `/v1/orgs/${orgId}/provider/job-logs`, {
    job_date: new Date(Date.now() - 20 * 86_400_000).toISOString().slice(0, 10),
    service_system_node_id: system,
  });
  const past = await customer(browser, 'past');
  const since = now();
  const sent = await bff(page, 'POST', `/v1/orgs/${orgId}/review-invitations`, {
    provider_job_log_id: job.id,
    channel: 'email',
    invited_contact: past.email,
  });
  test.skip(sent.body.code === 'FEATURE_DISABLED', 'needs the flag reviews.invitation_email.enabled');
  expect(sent.status, JSON.stringify(sent.body)).toBe(201);
  await page.goto('/en/provider/reviews?t=invitations');
  const invitations = page.getByTestId('invitation-list');
  await expect(invitations.getByText('By email')).toBeVisible({ timeout: 60_000 });

  const token = (await readMail(past.email, 'review.invitation', since)).variables.link!.split('#')[1]!;
  await okAttested(past.page, 'invitation', 'POST', '/v1/review-invitations/open', { token });
  const code = (await readMail(past.email, 'review.invitation_code', since)).variables.code!;
  const verified = await ok(past.page, 'POST', '/v1/review-invitations/verify', { token, code });
  const review = await okAttested(past.page, 'review', 'POST', '/v1/reviews', {
    subject_organization_id: orgId,
    subject_type: 'provider',
    overall_rating: 5,
    body: 'They fixed the brakes the same day.',
    content_locale: 'en',
    invitation_grant: verified.invitation_grant,
  });
  expect(review).toMatchObject({
    status: 'pending_approval',
    confirmation_path: 'approval_based',
    business_confirmation_status: 'confirmed',
  });
  expect(((await ok(page, 'GET', `/v1/orgs/${orgId}/review-approvals?limit=20`)) as { items: Json[] }).items).toHaveLength(0);
  await page.reload();
  await expect(invitations.getByText('Review written')).toBeVisible({ timeout: 60_000 });
  await page.goto('/en/provider/reviews?t=approvals');
  await expect(page.getByRole('heading', { level: 1, name: 'Reviews' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('approval-list')).toHaveCount(0);
});
