// PP12 E2E (strict): the owner invites a staff member from the Team page; the staff member accepts the mailed link and
// sees only what the server allows: no Team, Profile or Insights, an "Ask the owner" page at /team, and Settings and
// Help, where the owner's actions are not offered. Agreeing to the AI consent and changing a role need a second step
// (AAL2) that the E2E sign-in does not do: those are covered by settings.test.tsx and team.test.tsx.
import { expect, test } from '@playwright/test';
import { backendUp, now, readMail } from './account';
import { bff, ok, readyBusiness, signIn } from './portal';

test.beforeEach(async ({ request }) => {
  test.skip(!(await backendUp(request)), 'needs the backend (`pnpm int:env backend` in backend/)');
});

test('PP12: an invited staff member sees only what the server allows', async ({ page, browser }) => {
  test.setTimeout(420_000);
  const orgId = await readyBusiness(page, 'Team Garage');
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/publish`);

  // The staff member has an account first: the invitation goes to that address.
  const staffContext = await browser.newContext();
  const staff = await staffContext.newPage();
  const email = await signIn(staff, '/en/provider/dashboard', 'staff');
  await staff.waitForURL(/\/en\/provider\//, { timeout: 60_000 });

  // The owner invites from the Team page.
  await page.goto('/en/provider/team');
  await expect(page.getByRole('heading', { level: 1, name: 'Team' })).toBeVisible({ timeout: 60_000 });
  const invite = page.getByRole('form', { name: 'Invite someone' });
  await invite.getByLabel('Email address').fill(email);
  await invite.getByLabel('Role').selectOption('provider_staff');
  const since = now();
  await invite.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText(`Invitation sent to ${email}.`, { exact: false })).toBeVisible({ timeout: 30_000 });
  const token = (await readMail(email, 'organization.member_invitation', since)).variables.link!.split('#')[1]!;
  expect((await bff(staff, 'POST', '/v1/invitations/accept', { token })).status).toBe(200);

  // As staff: the sections the role may open, and the server's answer for the rest.
  await staff.goto('/en/provider/dashboard');
  const nav = staff.getByRole('navigation').first();
  for (const name of ['Dashboard', 'Requests', 'Calendar', 'Reviews', 'Settings', 'Help'])
    await expect(nav.getByRole('link', { name, exact: true })).toBeVisible({ timeout: 60_000 });
  for (const name of ['Team', 'Business profile', 'Insights']) await expect(nav.getByRole('link', { name, exact: true })).toHaveCount(0);
  await staff.goto('/en/provider/team');
  await expect(staff.getByText('Your role in this business cannot open this page.', { exact: false })).toBeVisible({ timeout: 60_000 });
  expect([403, 404]).toContain((await bff(staff, 'GET', `/v1/orgs/${orgId}/members?limit=5`)).status);

  // Settings: every member reads the consent and the plan; only the owner acts.
  await staff.goto('/en/provider/settings?t=consents');
  await expect(staff.getByText('Only the owner', { exact: false }).first()).toBeVisible({ timeout: 60_000 });
  await expect(staff.getByRole('button', { name: 'Agree for this business' })).toHaveCount(0);
  await staff.goto('/en/provider/settings?t=plan');
  await expect(staff.getByRole('heading', { name: 'Your plan' })).toBeVisible({ timeout: 60_000 });
  await expect(staff.getByRole('button', { name: /^Request / })).toHaveCount(0);

  // Help: a request filed for the business, then its thread.
  await staff.goto('/en/provider/help');
  await staff.getByRole('button', { name: 'New request' }).click();
  await staff.getByLabel('Topic').selectOption('other');
  await staff.getByLabel('Subject').fill('Opening hours');
  await staff.getByLabel('What happened?').fill('How do I show the holiday hours?');
  await staff.getByRole('button', { name: 'Send' }).click();
  await expect(staff.getByTestId('support-thread')).toContainText('How do I show the holiday hours?', { timeout: 30_000 });
  const mine = (await ok(staff, 'GET', '/v1/support/tickets?limit=5')) as { items: { organization_id: string; app_area: string }[] };
  expect(mine.items[0]).toMatchObject({ organization_id: orgId, app_area: 'web_portal' });
  await staffContext.close();
});
