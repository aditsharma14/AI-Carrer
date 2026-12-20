// @ts-check
const { test, expect } = require('@playwright/test');
const { mockApi } = require('./support');

// Layout at three widths: a phone, a tablet and a laptop. The failure that matters most is a page that scrolls sideways, so every page is
// checked for it; the signed-in shell is also checked for the menu: on a phone it is a drawer behind a button, on a laptop it is always there.
const WIDTHS = [
  { name: 'phone', width: 360, height: 740 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'laptop', width: 1280, height: 800 },
];
const PUBLIC = ['/', '/features', '/pricing', '/about', '/login', '/signup', '/privacy', '/terms'];
const SEEKER = ['/app/dashboard', '/app/resumes', '/app/job-matching', '/app/skill-gap', '/app/coach', '/app/settings/profile'];
const RECRUITER = ['/app/dashboard', '/app/jobs', '/app/candidates', '/app/team', '/app/analytics'];

/** @param {import('@playwright/test').Page} page */
async function noSidewaysScroll(page) {
  const { scroll, inner } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  expect(scroll, `page is ${scroll}px wide in a ${inner}px window`).toBeLessThanOrEqual(inner);
}

for (const size of WIDTHS) {
  test.describe(`${size.name} (${size.width}px)`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    for (const url of PUBLIC) {
      test(`public ${url} does not scroll sideways`, async ({ page }) => {
        await mockApi(page, null);
        await page.goto(url);
        await expect(page.locator('main h1').first()).toBeVisible();
        await noSidewaysScroll(page);
      });
    }

    for (const [role, urls] of /** @type {const} */ ([['seeker', SEEKER], ['recruiter', RECRUITER]])) {
      for (const url of urls) {
        test(`${role} ${url} does not scroll sideways`, async ({ page }) => {
          await mockApi(page, role);
          await page.goto(url);
          await expect(page.locator('main')).toBeVisible();
          await page.waitForLoadState('networkidle');
          await noSidewaysScroll(page);
        });
      }
    }

    test('the navigation menu is a drawer on a phone and a fixed column otherwise', async ({ page }) => {
      await mockApi(page, 'seeker');
      await page.goto('/app/dashboard');
      await expect(page.locator('main')).toBeVisible();
      const menuButton = page.getByRole('button', { name: 'Open menu' });
      if (size.width < 768) {
        await expect(page.getByRole('link', { name: 'Resumes' })).toBeHidden();
        await menuButton.click();
        const drawer = page.getByRole('dialog', { name: 'Navigation menu' });
        await expect(drawer).toBeVisible();
        await drawer.getByRole('link', { name: 'Resumes' }).click();
        await expect(page).toHaveURL(/\/app\/resumes/);
        await expect(drawer).toBeHidden();
      } else {
        await expect(page.getByRole('link', { name: 'Resumes' })).toBeVisible();
        await expect(menuButton).toBeHidden();
      }
    });
  });
}
