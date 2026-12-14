// Provider plan PP8b (T3-T4): posts and the media library on desktop against the live backend (strict mode for the
// acceptance run: README "Strict sign-in"). The owner writes a tip with a photo, publishes it, edits the live post
// with a phone number (back to review), then deletes it. The library lists the post's photo and links back to it.
import { expect, test } from '@playwright/test';
import { backendUp } from './account';
import { jpeg, ok, readyBusiness, type Json } from './portal';

test.beforeEach(async ({ request }) => {
  test.skip(!(await backendUp(request)), 'needs the backend (`pnpm int:env backend` in backend/)');
});

type Post = { id: string; status: string; moderation_status: string; body: string; media: { media_asset_id: string }[] };

test('PP8b: a tip with a photo, published, edited while live, found in the library and deleted', async ({ page }) => {
  test.setTimeout(300_000);
  const orgId = await readyBusiness(page, 'Posts Garage');
  await ok(page, 'POST', `/v1/orgs/${orgId}/provider/publish`);
  const posts = async () => ((await ok(page, 'GET', `/v1/orgs/${orgId}/posts?limit=50`)) as { items: Post[] }).items;

  await page.goto('/en/provider/portfolio?tab=posts');
  await expect(page.getByTestId('tab-posts')).toHaveAttribute('aria-current', 'page', { timeout: 60_000 });
  await page.getByTestId('post-new').click();
  const form = page.getByTestId('post-form');
  await expect(form).toBeVisible({ timeout: 30_000 });
  await form.getByLabel(/^Title/).fill('Check your tyres');
  await form.getByLabel(/^Text/).fill('Check your tyre pressure once a month, when the tyres are cold.');
  await page
    .getByTestId('dropzone-post:new')
    .locator('input[type=file]')
    .setInputFiles([{ name: 'tyre.jpg', mimeType: 'image/jpeg', buffer: await jpeg(page, 800, 600) }]);
  await expect(page.locator('[data-upload-phase="ready"]')).toHaveCount(1, { timeout: 90_000 });
  await page.getByTestId('post-save').click();
  await page.waitForURL(/[?&]p=[0-9a-f-]{36}/, { timeout: 60_000 });
  const postId = /[?&]p=([0-9a-f-]{36})/.exec(page.url())![1]!;
  // The saved post's editor opens with the message of the save (kept across the remount).
  await expect(page.getByTestId('post-form').getByRole('status')).toHaveText('Saved.');
  await expect.poll(async () => (await posts()).find((p) => p.id === postId)?.media.length, { timeout: 30_000 }).toBe(1);

  // Publish: the photo may still be checked (MEDIA_NOT_READY), so try until it goes live.
  await expect
    .poll(
      async () => {
        await page
          .getByTestId('post-publish')
          .click({ timeout: 5_000 })
          .catch(() => undefined);
        return (await posts()).find((p) => p.id === postId)?.status;
      },
      { timeout: 120_000, intervals: [3_000] },
    )
    .toBe('published');
  await page.reload();
  await expect(page.getByText(/This post is live/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('post-list').locator(`a[href*="p=${postId}"]`).getByText('Live')).toBeVisible();

  // A phone number in the text sends the live post back to review.
  await page.getByTestId('post-form').getByLabel(/^Text/).fill('Check your tyre pressure monthly. Call 0912 345 6789 to book a check.');
  await page.getByTestId('post-save').click();
  await expect(page.getByText(/back to draft until it is approved/)).toBeVisible({ timeout: 30_000 });
  const edited = (await posts()).find((p) => p.id === postId)!;
  expect(edited).toMatchObject({ status: 'draft', moderation_status: 'pending' });

  // The library lists the post's photo and links back to the post.
  const asset = edited.media[0]!.media_asset_id;
  await page.getByTestId('tab-library').click();
  const tile = page.getByTestId('library-grid').locator(`[data-asset="${asset}"]`);
  await expect(tile).toBeVisible({ timeout: 60_000 });
  await tile.getByRole('link', { name: /Check your tyres/ }).click();
  await page.waitForURL(new RegExp(`p=${postId}`), { timeout: 30_000 });

  // Delete, after asking.
  await page.getByTestId('post-delete').click();
  await page.getByTestId('post-delete-confirm').click();
  await page.waitForURL((u) => !u.searchParams.has('p'), { timeout: 30_000 });
  await expect
    .poll(async () => (await posts()).some((p: Json & Post) => p.id === postId && p.status !== 'removed'), { timeout: 30_000 })
    .toBe(false);
});
