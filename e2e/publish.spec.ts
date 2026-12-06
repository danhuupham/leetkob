// Critical TA journey: sign in with password credentials, clear the review queue,
// and publish grades.
import { test, expect } from '@playwright/test';

test('a TA signs in, reviews the pending submission, then publishes the lab', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in to LeeTKOB' })).toBeVisible();

  await page.getByLabel('Username or email').fill('ta_a');
  await page.getByLabel('Password', { exact: true }).fill('leetkob123');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('heading', { name: 'Welcome back, ta_a' })).toBeVisible();
  await page
    .locator('.sidebar')
    .getByRole('button', { name: /Merge sort/ })
    .click();

  const publish = page.getByRole('button', { name: 'Publish grades' });
  await page.getByRole('button', { name: 'Confirm stu1' }).click();
  await expect(page.getByRole('status')).toContainText('Reviewed submission 1');

  await publish.click();
  await expect(page.getByRole('status')).toContainText(/^Published at /);
});
