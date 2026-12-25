// @ts-check
const { test, expect } = require('@playwright/test');
const { mockApi } = require('./support');

// P2-12: on a phone a table must not hide the controls that matter. A page that does not scroll sideways can still clip a column inside a
// scrolling card (Team: Role, Status and Remove; Jobs: Applicants and Status were off screen with nothing to say they were there). So
// every link, button and field in the page is checked to be inside the screen AND inside every box that clips it.
test.use({ viewport: { width: 360, height: 740 } });

const LONG = 'Senior Staff Platform Reliability Engineering Lead (Distributed Systems, Payments and Data Infrastructure)';
const MEMBERS = [
  { membershipId: 'm1', id: 'u1', name: 'Ada Administrator-Longname', email: 'ada.administrator-longname@example-company.test', role: 'org_admin', status: 'active' },
  { membershipId: 'm2', id: 'u2', name: 'Rae Recruiter', email: 'rae@example.test', role: 'recruiter', status: 'active' },
];
const JOBS = [
  { id: 'j1', title: LONG, status: 'open', applicantCount: 12, createdAt: '2026-12-01T10:00:00Z' },
  { id: 'j2', title: 'Designer', status: 'draft', applicantCount: 0, createdAt: '2026-12-02T10:00:00Z' },
];

/** What a person could not reach: controls outside the screen or clipped by a box that scrolls. @param {import('@playwright/test').Page} page */
async function unreachable(page) {
  return page.evaluate(() => {
    const inner = window.innerWidth;
    const bad = /** @type {string[]} */ ([]);
    for (const el of document.querySelectorAll('main a[href], main button, main select, main input, main textarea')) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const label = (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40);
      if (rect.right > inner + 1 || rect.left < -1) bad.push(`${label}: outside the screen`);
      for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        if (style.overflowX === 'visible') continue;
        const box = parent.getBoundingClientRect();
        if (rect.right > box.right + 1 || rect.left < box.left - 1) {
          bad.push(`${label}: clipped by a scrolling box`);
          break;
        }
      }
    }
    return bad;
  });
}

test('Team: every control is reachable without scrolling a box sideways', async ({ page }) => {
  await mockApi(page, 'org_admin');
  await page.route('**/api/v1/organizations/members', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(MEMBERS) }));
  await page.route('**/api/v1/organizations/invites', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ items: [] }) }));
  await page.goto('/app/team');
  await expect(page.getByRole('combobox', { name: 'Role of Rae Recruiter' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove Rae Recruiter' })).toBeVisible();
  expect(await unreachable(page)).toEqual([]);
});

test('Jobs: the applicants and the status of every job are on the screen', async ({ page }) => {
  await mockApi(page, 'recruiter');
  await page.route('**/api/v1/jobs**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ items: JOBS, nextCursor: null }) }));
  await page.goto('/app/jobs');
  await expect(page.getByText('Designer').first()).toBeVisible();
  const text = await page.locator('main').innerText();
  expect(text).toMatch(/12/); // the applicant count
  expect(await unreachable(page)).toEqual([]);
  // the status of the second job is on the screen too
  const status = page.locator('td[data-label="Status"]').nth(1);
  await expect(status).toContainText('draft');
  const box = await status.boundingBox();
  expect(box && box.x + box.width).toBeLessThanOrEqual(360);
});

// Smaller cases from the same finding: a button that ran off the right edge, and a long unbroken word that was clipped instead of wrapped.
test('Learning: the page header and its button fit the screen', async ({ page }) => {
  await mockApi(page, 'seeker');
  await page.goto('/app/learning');
  await expect(page.locator('main h1').first()).toBeVisible();
  expect(await unreachable(page)).toEqual([]);
});

test('a job with one very long word is wrapped inside its card, not clipped', async ({ page }) => {
  const word = 'Supercalifragilisticexpialidocious'.repeat(4);
  await mockApi(page, 'recruiter');
  await page.route('**/api/v1/jobs/j1', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ id: 'j1', title: word, description: `Build ${word} and keep it running every day.`, status: 'open', applicantCount: 1, contentRev: 0, createdBy: 'u2', createdAt: '2026-12-01T10:00:00Z' }),
    })
  );
  await page.goto('/app/jobs/j1');
  await expect(page.locator('main h1').first()).toContainText('Supercalifragilistic');
  const clipped = await page.evaluate(() =>
    [...document.querySelectorAll('main h1, main p, main [class*="whitespace-pre-line"]')]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => `${el.tagName}: ${el.scrollWidth}px of ${el.clientWidth}px`)
  );
  expect(clipped).toEqual([]);
});

// NEW-3: nothing floats over the page on a phone. Every fixed element that is drawn is checked against the controls under it.
test('a phone shows no floating button, and the account menu still reaches Feedback', async ({ page }) => {
  await mockApi(page, 'recruiter');
  await page.goto('/app/dashboard');
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
  const floating = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => getComputedStyle(e).position === 'fixed' && getComputedStyle(e).pointerEvents !== 'none' && e.getBoundingClientRect().width > 0 && !e.closest('header,[role=dialog],[data-sonner-toaster],[class*=toast]')).map((e) => (e.textContent || e.tagName).trim().slice(0, 30)));
  expect(floating).toEqual([]);
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Send feedback' }).click();
  await expect(page.getByRole('dialog', { name: 'Send feedback' })).toBeVisible();
});
