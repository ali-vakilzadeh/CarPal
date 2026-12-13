// Provider plan PP6: Reza blocks days in the business web against the live backend (strict mode for the acceptance
// run: README "Strict sign-in"). A published business open every day blocks one day on the Time off tab; the calendar
// draws that day as time off, and the public availability a customer books from offers no slot on it while the days
// around it keep theirs (acceptance: "A blocked day offers no slots on the customer side"). The buffer then goes from
// 30 to 45 minutes on the Hours tab: saved when the plan includes capacity tools, refused without changing anything
// when it does not.
import { expect, test } from '@playwright/test';
import { backendUp } from './account';
import { ok, readyBusiness, type Json } from './portal';

test.beforeEach(async ({ request }) => {
  test.skip(!(await backendUp(request)), 'needs the backend (`pnpm int:env backend` in backend/)');
});

const TZ = 'Asia/Tehran';
const shopDay = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

test('Ch.4: a blocked day offers no slots on the customer side', async ({ page }) => {
  test.setTimeout(240_000);
  const orgId = await readyBusiness(page, 'Calendar Garage');
  const locationId = ((await ok(page, 'GET', `/v1/orgs/${orgId}/locations?limit=5`)) as { items: Json[] }).items[0]!.id as string;
  // Open every day 09:00-17:00, one car at a time, no break (no capacity tools needed).
  for (let day = 0; day < 7; day++) {
    await ok(page, 'POST', `/v1/orgs/${orgId}/provider/availability-rules`, {
      location_id: locationId,
      day_of_week: day,
      start_time: '09:00',
      end_time: '17:00',
      slot_duration_minutes: 60,
      appointment_types: ['repair'],
      max_concurrent_appointments: 1,
      buffer_minutes: 0,
    });
  }
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/publish`);

  // Block one day a week ahead on the Time off tab.
  const blocked = addDays(shopDay(new Date().toISOString()), 7);
  await page.goto('/en/provider/calendar?tab=timeoff');
  await page.getByLabel('First day').fill(blocked);
  await page.getByLabel(/^Last day/).fill(blocked);
  await page.getByLabel('Note (optional)').fill('Family day');
  await page.getByRole('button', { name: 'Block these days' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'is blocked' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('time-off-list')).toContainText('Family day');

  // The calendar draws the day as time off.
  await page.goto(`/en/provider/calendar?d=${blocked}`);
  await expect(page.getByTestId(`day-${blocked}`).getByTestId('time-off-band')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId(`day-head-${blocked}`).getByTestId('day-load')).toHaveText('Closed for time off');

  // The customer side: no slot on the blocked day, slots on the days around it.
  const avail = (await ok(
    page,
    'GET',
    `/v1/public/orgs/${orgId}/availability?location_id=${locationId}&from=${addDays(blocked, -1)}&days=3`,
  )) as {
    slots: { start_at: string }[];
  };
  const perDay = (day: string) => avail.slots.filter((s) => shopDay(s.start_at) === day).length;
  expect(perDay(blocked)).toBe(0);
  expect(perDay(addDays(blocked, -1))).toBeGreaterThan(0);
  expect(perDay(addDays(blocked, 1))).toBeGreaterThan(0);

  // Ch.8: the break from 30 to 45 minutes. Saved with capacity tools in the plan, refused without them.
  await page.goto('/en/provider/calendar?tab=hours');
  const buffers = page.getByTestId('buffer-choices');
  await buffers.getByRole('button', { name: '45 min' }).click();
  await page.getByRole('button', { name: 'Save hours' }).click();
  const saved = page.getByText('Hours saved.');
  const refused = page.getByText('Your plan does not include these settings');
  await expect(saved.or(refused)).toBeVisible({ timeout: 30_000 });
  const rules = (
    (await ok(page, 'GET', `/v1/orgs/${orgId}/provider/availability-rules?location_id=${locationId}&limit=50`)) as { items: Json[] }
  ).items;
  const active = rules.filter((r) => r.status !== 'inactive');
  if (await saved.isVisible()) expect(active.every((r) => r.buffer_minutes === 45)).toBe(true);
  else expect(active.every((r) => (r.buffer_minutes ?? 0) === 0)).toBe(true);
});
