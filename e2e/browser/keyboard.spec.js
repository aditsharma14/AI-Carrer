// @ts-check
const { test, expect } = require('@playwright/test');
const { mockApi } = require('./support');

// Journeys done with the keyboard only (no mouse click on the thing being tested).
test.describe('keyboard journeys', () => {
  test.beforeEach(async ({ page }) => {
    await mockApi(page, 'seeker');
    // The toggle cycles light, dark, system: start from light, but never overwrite a choice made during the test (the script runs on reload too).
    await page.addInitScript(() => {
      if (!localStorage.getItem('theme')) localStorage.setItem('theme', 'light');
    });
    await page.goto('/app/dashboard');
    await expect(page.locator('main')).toBeVisible();
  });

  test('the first Tab stop is the skip link, and it moves focus to the main content', async ({ page }) => {
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to main content' });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();
  });

  test('Ctrl+K opens the palette, typing filters, Enter goes there, and Escape gives focus back', async ({ page }) => {
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: /command palette|search/i });
    await expect(palette).toBeVisible();
    await expect(palette.getByRole('combobox')).toBeFocused();
    await page.keyboard.type('resum');
    await expect(palette.getByRole('option')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/app\/resumes/);
    await expect(palette).toBeHidden();

    await page.keyboard.press('Control+k');
    await expect(palette).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
  });

  test('g then a number jumps to a page, and ? lists the shortcuts', async ({ page }) => {
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('g');
    await page.keyboard.press('2');
    await expect(page).toHaveURL(/\/app\/resumes/);
    await page.keyboard.press('?');
    await expect(page.getByRole('dialog', { name: /keyboard shortcuts/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
  });

  test('the account menu opens and closes with the keyboard and focus returns to its button', async ({ page }) => {
    const button = page.getByRole('button', { name: 'Account menu' });
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toBeHidden();
    await expect(button).toBeFocused();
  });

  test('the theme switch works from the keyboard and the choice survives a reload', async ({ page }) => {
    const toggle = page.getByRole('button', { name: /theme/i }).first();
    await toggle.focus();
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
    await page.keyboard.press('Enter');
    const after = await page.evaluate(() => document.documentElement.dataset.theme);
    expect(after).toBe('dark');
    await page.reload();
    await expect(page.locator('main')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(after);
  });
});

test.describe('keyboard journeys on a phone', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('the menu drawer traps focus, closes with Escape and returns focus to the menu button', async ({ page }) => {
    await mockApi(page, 'seeker');
    await page.goto('/app/dashboard');
    await expect(page.locator('main')).toBeVisible();
    const button = page.getByRole('button', { name: 'Open menu' });
    await button.focus();
    await page.keyboard.press('Enter');
    const drawer = page.getByRole('dialog', { name: 'Navigation menu' });
    await expect(drawer).toBeVisible();
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press('Tab');
      expect(await drawer.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(button).toBeFocused();
  });
});

// NEW-3: on a phone the Feedback button is not drawn; the account menu must reach it with the keyboard alone.
test('at 360 px the account menu opens with Enter and Feedback opens from it with the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await mockApi(page, 'seeker');
  await page.goto('/app/dashboard');
  const menu = page.getByRole('button', { name: 'Account menu' });
  await menu.focus();
  await page.keyboard.press('Enter');
  const item = page.getByRole('menuitem', { name: 'Send feedback' });
  await expect(item).toBeVisible();
  await expect(item).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Send feedback' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(menu).toBeFocused();
});
