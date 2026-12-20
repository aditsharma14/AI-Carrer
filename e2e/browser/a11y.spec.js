// @ts-check
const { test, expect } = require('@playwright/test');
const { mockApi, axeViolations, setTheme } = require('./support');

// axe-core in a real browser (jsdom cannot check colour contrast), in both themes, on every public page and on the signed-in pages of
// both roles. WCAG 2.0/2.1 A and AA rules. Any violation fails; there is no allow-list.
const PUBLIC = ['/', '/features', '/pricing', '/about', '/login', '/signup', '/privacy', '/terms'];
const SEEKER = ['/app/dashboard', '/app/resumes', '/app/job-matching', '/app/skill-gap', '/app/coach', '/app/settings/profile'];
const RECRUITER = ['/app/dashboard', '/app/jobs', '/app/candidates', '/app/team', '/app/analytics'];

for (const theme of /** @type {const} */ (['light', 'dark'])) {
  test.describe(`axe, ${theme} theme`, () => {
    test.beforeEach(async ({ page }) => setTheme(page, theme));

    for (const url of PUBLIC) {
      test(`public ${url}`, async ({ page }) => {
        await mockApi(page, null);
        await page.goto(url);
        await expect(page.locator('main h1').first()).toBeVisible();
        await page.waitForLoadState('networkidle');
        expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
        expect(await axeViolations(page)).toEqual([]);
      });
    }

    for (const [role, urls] of /** @type {const} */ ([['seeker', SEEKER], ['recruiter', RECRUITER]])) {
      for (const url of urls) {
        test(`${role} ${url}`, async ({ page }) => {
          await mockApi(page, role);
          await page.goto(url);
          await expect(page.locator('main')).toBeVisible();
          await page.waitForLoadState('networkidle');
          expect(await axeViolations(page)).toEqual([]);
        });
      }
    }
  });
}
