// PP11 E2E (strict): Insights in the business web. Without the business's consent the heatmap says why it is missing;
// with it, publishing builds the heatmap. A finished visit becomes evidence of its skill, opened from the Skills tab.
// The plan links to the page of each step. AI suggestions asked for here are labelled, counted on the dashboard and
// decided; a plan that refuses them is covered by insights.test.tsx.
import { expect, test } from '@playwright/test';
import { backendUp } from './account';
import { closedVisit, ok, readyBusiness, signIn, type Json } from './portal';

test.beforeEach(async ({ request }) => {
  test.skip(!(await backendUp(request)), 'needs the backend (`pnpm int:env backend` in backend/)');
});

test('Ch.10: the heatmap, the proof of a skill, the plan and the AI suggestions', async ({ page, browser }) => {
  test.setTimeout(420_000);
  const orgId = await readyBusiness(page, 'Insight Garage');
  const system = ((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/service-categories?limit=5`)) as { items: Json[] }).items[0]!
    .taxonomy_node_id as string;
  const skill = await ok(page, 'POST', `/v1/orgs/${orgId}/provider/capabilities`, {
    service_system_node_id: system,
    experience_level: 'specialist',
    public_visibility: true,
  });

  // P-INS-01 without the consent: the reason, and the figures of the period all the same.
  await page.goto('/en/provider/insights');
  await expect(page.getByRole('heading', { level: 1, name: 'Insights' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('This business has not agreed yet to AI using its data, so there is no skill heatmap.')).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId('insight-figures')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('not-counted')).toContainText('Profile views from the map');

  // With the consent, publishing builds it.
  const policy = await ok(page, 'GET', '/v1/policies/provider_analytics_ai_use');
  await ok(page, 'POST', `/v1/orgs/${orgId}/consents`, {
    consent_type: 'provider_analytics_ai_use',
    policy_version: policy.policy_version,
  });
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/publish`);
  const heatmap = async () => (await ok(page, 'GET', `/v1/orgs/${orgId}/provider/ai/skill-heatmap`)) as { entries: Json[] };
  await expect.poll(async () => (await heatmap()).entries.length, { timeout: 120_000, intervals: [2_000] }).toBeGreaterThan(0);
  await page.reload();
  const area = (await heatmap()).entries.find((e) => e.scope_type === 'service_system')!;
  const name = (area.node as { label: { text: string } }).label.text;
  await expect(page.getByTestId('heatmap').getByText(name, { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('heatmap')).toContainText(`Score ${Math.round(Number(area.score))} of 100`);

  // P-INS-02: a finished visit proves the skill.
  const visitor = await (await browser.newContext()).newPage();
  await signIn(visitor, '/en/provider', 'ins');
  await visitor.waitForURL(/\/en\/provider/, { timeout: 60_000 });
  const visitId = await closedVisit(page, visitor, orgId);
  await expect
    .poll(
      async () =>
        ((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/capabilities/${skill.id as string}/evidence?limit=20`)) as { items: Json[] })
          .items.length,
      { timeout: 120_000, intervals: [2_000] },
    )
    .toBeGreaterThan(0);
  await page.getByRole('link', { name: 'Skills', exact: true }).click();
  await page
    .getByTestId('skill-list')
    .getByRole('link', { name: new RegExp(name) })
    .first()
    .click({ timeout: 30_000 });
  const detail = page.getByTestId('skill-detail');
  await expect(detail.getByText('How the level is set')).toBeVisible({ timeout: 30_000 });
  const proof = detail.getByTestId('evidence-list').getByRole('link', { name: 'Finished appointment' });
  await expect(proof).toBeVisible({ timeout: 30_000 });
  await proof.click();
  await expect(page).toHaveURL(new RegExp(visitId), { timeout: 30_000 });

  // P-INS-03: each step opens the page that does it.
  await page.goto('/en/provider/insights?t=plan');
  await expect(page.getByTestId('plan-items').getByRole('link', { name: 'Get your first reviews' })).toHaveAttribute(
    'href',
    '/en/provider/reviews?t=invitations',
    { timeout: 60_000 },
  );

  // P-INS-04: asking makes suggestions labelled as AI. Accepting one records the answer and changes nothing itself.
  await page.getByRole('link', { name: 'AI suggestions', exact: true }).click();
  await expect(page.getByText('No suggestions are waiting')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Suggest from my profile' }).click();
  await expect(page.getByText('Done. Anything new is listed on this page.')).toBeVisible({ timeout: 90_000 });
  const rows = page.getByTestId('suggestion-list').getByRole('listitem');
  const first = rows.first();
  await expect(first.getByText('Written by AI')).toBeVisible({ timeout: 30_000 });
  const pending = async () =>
    ((await ok(page, 'GET', `/v1/orgs/${orgId}/ai/suggestions?status=pending&limit=50`)) as { items: Json[] }).items;
  const waiting = (await pending()).length;
  const before = await ok(page, 'GET', `/v1/orgs/${orgId}/provider/profile`);

  // The dashboard counts them and leads here.
  await page.goto('/en/provider/dashboard');
  await page.getByRole('link', { name: /AI suggestions/ }).click({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/en\/provider\/insights\?t=suggestions/, { timeout: 30_000 });
  await first.getByRole('button', { name: 'Accept', exact: true }).click({ timeout: 30_000 });
  await expect(page.getByText('Accepted. Your profile has not changed yet.')).toBeVisible({ timeout: 30_000 });
  expect((await pending()).length).toBe(waiting - 1);
  expect((await ok(page, 'GET', `/v1/orgs/${orgId}/provider/profile`)).completeness_gaps).toEqual(before.completeness_gaps);
});
