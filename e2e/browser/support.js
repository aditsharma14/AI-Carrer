// @ts-check
const path = require('path');
const fs = require('fs');

// Read when first needed: the visual specs run in a docker image that has no frontend/node_modules.
let axeSource = '';
function axeScript() {
  axeSource ||= fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');
  return axeSource;
}

const USERS = {
  seeker: { id: 'u1', name: 'Sam Seeker', email: 'sam@example.test', role: 'seeker' },
  recruiter: { id: 'u2', name: 'Rae Recruiter', email: 'rae@example.test', role: 'recruiter' },
};

/**
 * Answers every API call the app makes. Signed in as `role`, or anonymous when role is null. Unknown endpoints get an empty page of results so a
 * page shows its empty state instead of an error.
 * @param {import('@playwright/test').Page} page
 * @param {'seeker' | 'recruiter' | 'org_admin' | null} role
 */
async function mockApi(page, role) {
  // The page asks the server whether a session exists only in a browser that has signed in before (P2-19): this one has.
  if (role) await page.addInitScript(() => localStorage.setItem('sessionHint', '1'));
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname.replace(/^.*\/api\/v1/, '');
    /** @param {number} status @param {any} body */
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (p === '/auth/refresh') return role ? json(200, { accessToken: 'test-token' }) : json(401, { error: { code: 'UNAUTHENTICATED', message: 'No session' } });
    // Public: the demo list answers 404 when the demo is off (anything else here would be a 401 and send the page back to /login).
    if (p === '/demo/accounts') return json(404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
    if (!role) return json(401, { error: { code: 'UNAUTHENTICATED', message: 'No session' } });
    if (p === '/auth/me') return json(200, role === 'org_admin' ? USERS.recruiter : USERS[role]);
    if (p === '/organizations/my-memberships') return json(200, [{ orgId: 'o1', orgName: 'Acme', role }]);
    if (p === '/organizations/members') return json(200, []);
    // Lists come as { items, nextCursor }. One resume and one job carry long titles, the usual cause of a page that scrolls sideways.
    const long = 'Senior Staff Platform Reliability Engineering Lead (Distributed Systems, Payments and Data Infrastructure)';
    if (p === '/resumes') return json(200, { items: [{ id: 'r1', title: long, status: 'ready', createdAt: '2026-12-01T10:00:00Z' }], nextCursor: null });
    if (p === '/jobs') return json(200, { items: [{ id: 'j1', title: long, status: 'open', createdAt: '2026-12-01T10:00:00Z' }], nextCursor: null });
    return json(200, { items: [], nextCursor: null });
  });
}

/**
 * Runs axe-core in the page and returns the violations (serious and critical ones fail a test).
 * @param {import('@playwright/test').Page} page
 */
async function axeViolations(page) {
  // Elements fade in (framer-motion sets an inline opacity and animates it to 1). Axe measures the colour it sees, so a text caught at 40%
  // opacity fails contrast on a slow machine (it did on the CI runner). Wait until every animated element has finished.
  await page.waitForFunction(
    // Only elements with text that are on screen matter: the decorative blobs pulse forever, and sections below the fold stay at opacity 0
    // until they are scrolled into view (axe does not measure those).
    () =>
      [...document.querySelectorAll('[style*="opacity"]')]
        .filter((e) => /** @type {HTMLElement} */ (e).innerText?.trim())
        .filter((e) => e.getBoundingClientRect().top < window.innerHeight && e.getBoundingClientRect().bottom > 0)
        .every((e) => getComputedStyle(e).opacity === '1'),
    undefined,
    { timeout: 10_000 }
  );
  await page.evaluate(axeScript());
  return page.evaluate(async () => {
    const r = await /** @type {any} */ (window).axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
    return r.violations.map((/** @type {any} */ v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.slice(0, 3).map((/** @type {any} */ n) => n.target.join(' ')) }));
  });
}

/** @param {import('@playwright/test').Page} page @param {'light' | 'dark'} theme */
async function setTheme(page, theme) {
  await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
}

module.exports = { mockApi, axeViolations, setTheme, USERS };
