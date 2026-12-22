// @ts-check
const { test, expect } = require('@playwright/test');
const { mockApi, setTheme } = require('./support');

// Visual regression: a screenshot of each key screen, light and dark, on a laptop and on a phone, compared with a stored baseline
// (browser/__screenshots__, made on Linux in the Playwright docker image so CI matches). A change that moves pixels fails until a person
// looks at the diff and runs `npm run test:browser:update` (see docs/FRONTEND.md). Fonts are not fetched, animation is off, and the API is
// the test's own, so a diff is a real change to the page.
const SCREENS = [
  { name: 'landing', role: null, url: '/' },
  { name: 'pricing', role: null, url: '/pricing' },
  { name: 'login', role: null, url: '/login' },
  { name: 'seeker-dashboard', role: 'seeker', url: '/app/dashboard' },
  { name: 'seeker-resumes', role: 'seeker', url: '/app/resumes' },
  { name: 'recruiter-jobs', role: 'recruiter', url: '/app/jobs' },
];
const SIZES = [
  { name: 'laptop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
];

for (const size of SIZES) {
  for (const theme of /** @type {const} */ (['light', 'dark'])) {
    test.describe(`${size.name} ${theme}`, () => {
      test.use({ viewport: { width: size.width, height: size.height }, reducedMotion: 'reduce' });
      for (const screen of SCREENS) {
        test(screen.name, async ({ page }) => {
          await page.route((url) => ['fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname), (route) => route.abort()); // system font fallback, same everywhere
          await setTheme(page, theme);
          await mockApi(page, /** @type {any} */ (screen.role));
          await page.goto(screen.url);
          await expect(page.locator('main h1, main').first()).toBeVisible();
          await page.waitForLoadState('networkidle');
          await page.evaluate(() => document.fonts.ready);
          await expect(page).toHaveScreenshot(`${screen.name}-${size.name}-${theme}.png`, { fullPage: false });
        });
      }
    });
  }
}
