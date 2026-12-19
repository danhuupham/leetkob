import type { AddressInfo } from 'node:net';
import { test, expect } from '@playwright/test';
import { createApp } from '../dist/app.js';
import { open } from '../dist/db.js';
import { processNextJob } from '../dist/worker.js';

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
  await page.getByLabel('Updated mark (0–10, required if upholding)').fill('9');
  await page.getByRole('button', { name: 'Uphold appeal' }).click();
  await expect(page.locator('.appeal-card').getByText('upheld', { exact: true })).toBeVisible();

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
  await expect(page.locator('.appeal-card')).toContainText('ta_b');
});

test('student sees judge status transition from queued to AC via SSE without page reload', async ({
  page,
}) => {
  const db = open();
  const server = createApp(db).listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  try {
    await page.goto(`${base}/`);
    await page.getByLabel('Username or email').fill('stu3');
    await page.getByLabel('Password', { exact: true }).fill('leetkob123');
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByRole('heading', { name: 'Welcome back, stu3' })).toBeVisible();
    await page
      .locator('.sidebar')
      .getByRole('button', { name: /#3 · Binary search/ })
      .click();

    await page
      .getByLabel('C++17 Solution Editor')
      .fill('#include <iostream>\nint main() { return 0; }\n');

    let reloadsAfterSubmit = 0;
    const onNav = () => {
      reloadsAfterSubmit += 1;
    };

    await page.getByRole('button', { name: 'Submit C++' }).click();
    await expect(page.locator('.stepper')).toContainText('PENDING');
    page.on('framenavigated', onNav);

    // Process the queued job on the worker while the student page listens over SSE.
    await new Promise((r) => setTimeout(r, 200));
    const processed = await processNextJob({
      db,
      sandboxRunner: async () => {
        await new Promise((r) => setTimeout(r, 300));
        return {
          testVerdict: 'AC',
          compileStderr: '',
          testResults: [{ ordinal: 1, verdict: 'AC' }],
          durationMs: 300,
        };
      },
      constraintChecker: async () => [],
    });
    expect(processed).toBe(true);

    // Status transitions to Done + AC without any page reload.
    await expect(page.locator('.stepper')).toContainText('AC', { timeout: 10_000 });
    await expect(page.locator('.stepper')).toContainText('3. Done');
    await expect(page.getByText('Test #1: AC')).toBeVisible();
    page.off('framenavigated', onNav);
    expect(reloadsAfterSubmit).toBe(0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
