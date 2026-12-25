// @ts-check
const { test, expect } = require('@playwright/test');
const { mockApi } = require('./support');

// The Back button with unsaved text in a form (OBS-N1). Run against the production build in a real browser: the history is the browser's own.
// `navigation.entries()` (Chromium) shows every entry, forward ones too, so "does not pile up" is measured, not guessed.
const entries = (/** @type {import('@playwright/test').Page} */ page) => page.evaluate(() => ({ count: /** @type {any} */ (window).navigation.entries().length, index: /** @type {any} */ (window).navigation.currentEntry.index }));

test.describe('Back with unsaved text', () => {
  test.beforeEach(async ({ page }) => {
    await mockApi(page, 'recruiter');
    await page.route('**/api/v1/jobs', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'j9', title: 'Data Engineer', description: 'x', status: 'draft' }) })
        : route.fallback()
    );
    await page.route('**/api/v1/jobs/j9', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'j9', title: 'Data Engineer', description: 'x', status: 'draft', revision: 1 }) }));
    await page.goto('/app/dashboard');
    await page.getByRole('link', { name: 'Jobs', exact: true }).first().click();
    await page.getByRole('link', { name: 'New job' }).click();
    await expect(page.getByLabel('Job title')).toBeVisible();
  });

  test('stay, then Back asks again; leaving goes to the page before; Forward still works', async ({ page }) => {
    const before = await entries(page);
    await page.getByLabel('Job title').fill('Data Engineer');
    await expect.poll(async () => (await entries(page)).index).toBe(before.index + 1);

    await page.goBack();
    const dialog = page.getByRole('dialog', { name: 'Leave this page?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Keep editing' }).click();
    await expect(page.getByLabel('Job title')).toHaveValue('Data Engineer');

    await page.goBack();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Leave without saving' }).click();
    await expect(page).toHaveURL(/\/app\/jobs$/);

    await page.goForward();
    await expect(page).toHaveURL(/\/app\/jobs\/new$/);
    await expect(page.getByLabel('Job title')).toBeVisible();
  });

  test('edit, undo, edit again does not pile up entries', async ({ page }) => {
    const before = await entries(page);
    const title = page.getByLabel('Job title');
    for (let round = 0; round < 3; round += 1) {
      await title.fill('Data Engineer');
      await expect.poll(async () => (await entries(page)).index).toBe(before.index + 1);
      await title.fill('');
      await expect.poll(async () => (await entries(page)).index).toBe(before.index);
    }
    await title.fill('Data Engineer');
    await expect.poll(async () => (await entries(page)).index).toBe(before.index + 1);
    expect((await entries(page)).count).toBe(before.count + 1);
  });

  test('after saving, one Back press leaves the form', async ({ page }) => {
    await page.getByLabel('Job title').fill('Data Engineer');
    await page.getByLabel('Description').fill('Build the pipelines.');
    await expect.poll(async () => (await entries(page)).index).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Save as draft' }).click();
    await expect(page).toHaveURL(/\/app\/jobs\/j9$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/app\/jobs$/);
    await expect(page.getByRole('dialog', { name: 'Leave this page?' })).toHaveCount(0);
  });
});
