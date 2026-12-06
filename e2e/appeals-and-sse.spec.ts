import { test, expect } from '@playwright/test';

test('student appeals a published grade and TA upholds it with a new mark', async ({ page }) => {
  // 1. TA ta_b signs in and publishes Lab 2 (submission 3 already confirmed).
  await page.goto('/');
  await page.getByLabel('Username or email').fill('ta_b');
  await page.getByLabel('Password', { exact: true }).fill('leetkob123');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('heading', { name: 'Welcome back, ta_b' })).toBeVisible();
  await page
    .locator('.sidebar')
    .getByRole('button', { name: /#2 · Merge sort/ })
    .click();
  await page.getByRole('button', { name: 'Publish grades' }).click();
  await expect(page.getByRole('status')).toContainText(/^Published at /);

  // 2. Sign out and sign in as stu3 to file an appeal on Lab 2.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByLabel('Username or email').fill('stu3');
  await page.getByLabel('Password', { exact: true }).fill('leetkob123');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('heading', { name: 'Welcome back, stu3' })).toBeVisible();
  await page
    .locator('.sidebar')
    .getByRole('button', { name: /#2 · Merge sort/ })
    .click();

  await page
    .getByLabel('Request Grade Re-evaluation')
    .fill('Pointer loop followed assignment rules.');
  await page.getByRole('button', { name: 'Submit appeal' }).click();
  await expect(page.locator('.appeal-card').getByText('open')).toBeVisible();

  // 3. TA ta_b signs back in and upholds the appeal with adjusted mark 9.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByLabel('Username or email').fill('ta_b');
  await page.getByLabel('Password', { exact: true }).fill('leetkob123');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await page
    .locator('.sidebar')
    .getByRole('button', { name: /#2 · Merge sort/ })
    .click();
  await page.getByRole('tab', { name: /Appeals/ }).click();
  await page.getByLabel('Decision reason').fill('Confirmed compliant pointer implementation.');
  await page.getByLabel('Adjusted mark if upheld (optional)').fill('9');
  await page.getByRole('button', { name: 'Uphold appeal' }).click();
  await expect(page.locator('.appeal-card').getByText('upheld')).toBeVisible();

  // 4. stu3 signs back in and sees 9 / 10 mark.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByLabel('Username or email').fill('stu3');
  await page.getByLabel('Password', { exact: true }).fill('leetkob123');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await page
    .locator('.sidebar')
    .getByRole('button', { name: /#2 · Merge sort/ })
    .click();
  await expect(page.getByText('9 / 10')).toBeVisible();
});
