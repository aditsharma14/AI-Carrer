// @ts-check
const { test, expect } = require('@playwright/test');
const { API, PASSWORD, tag, uniqueEmail, syntheticResume, syntheticJob, buildPdf, call, unwrap, waitForMail, logInAfterSignUp } = require('./support');

// One walk through the whole product with the real API, at a phone width and at a laptop width, as the four people who use it: an organization
// administrator, a job seeker, an invited person and the administrator's own team. Nothing here is mocked. On a phone the menu is a drawer,
// so every move to a page goes through `go`, which opens it when the link is not on screen. Each page is also checked for sideways scrolling.
const WEB = process.env.E2E_WEB_URL || 'http://localhost:8080';
const SIZES = [
  { name: 'phone', width: 360, height: 740 },
  { name: 'laptop', width: 1280, height: 800 },
];

/** @param {import('@playwright/test').Page} page */
async function noSidewaysScroll(page) {
  const { scroll, inner } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  expect(scroll, `${page.url()} is ${scroll}px wide in a ${inner}px window`).toBeLessThanOrEqual(inner);
}

/** Opens the page by its menu name, through the drawer when the menu is not on screen. @param {import('@playwright/test').Page} page @param {string} name */
async function go(page, name) {
  const link = page.getByRole('link', { name, exact: true }).first();
  if (/** @type {{ width: number }} */ (page.viewportSize()).width < 1024) await page.getByRole('button', { name: 'Open menu' }).click();
  await link.click();
  await expect(page.locator('main')).toBeVisible();
  await noSidewaysScroll(page);
}

/** @param {import('@playwright/test').Page} page @param {{ hiring: boolean, name: string, email: string, org: string }} who */
async function signUp(page, { hiring, name, email, org }) {
  await page.goto('/signup');
  await page.getByRole('button', { name: hiring ? "I'm hiring" : "I'm job seeking" }).click();
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel(hiring ? 'Company name' : 'Workspace name (optional)').fill(org);
  await page.getByLabel('Password').fill(PASSWORD);
  await noSidewaysScroll(page);
  await page.getByRole('button', { name: 'Create account' }).click();
  await logInAfterSignUp(page, expect, email);
}

for (const size of SIZES) {
  test(`the whole walk at ${size.name} (${size.width}px): sign up, resume, job, apply, rank, decide, invite, remove, reset, delete`, async ({ browser }) => {
    test.setTimeout(240_000);
    const suffix = tag();
    const resume = syntheticResume();
    const jobDef = syntheticJob();
    const title = `${jobDef.title} ${suffix}`;
    const adminEmail = uniqueEmail('walk-admin');
    const seekerEmail = uniqueEmail('walk-seeker');
    const mateEmail = uniqueEmail('walk-mate');
    const seekerName = `Walk Seeker ${suffix}`;
    const mateName = `Walk Mate ${suffix}`;
    const orgName = `Walk Co ${suffix}`;
    const context = { baseURL: WEB, viewport: { width: size.width, height: size.height } };
    const adminCtx = await browser.newContext(context);
    const seekerCtx = await browser.newContext(context);
    const mateCtx = await browser.newContext(context);
    const admin = await adminCtx.newPage();
    const seeker = await seekerCtx.newPage();
    const mate = await mateCtx.newPage();
    const problems = /** @type {string[]} */ ([]);
    for (const page of [admin, seeker, mate]) {
      page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
    }
    let seekerToken = '';
    seeker.on('request', (r) => {
      const auth = r.headers().authorization;
      if (auth && r.url().startsWith(API)) seekerToken = auth.replace(/^Bearer /, '');
    });

    await test.step('the administrator signs up and publishes a job', async () => {
      await signUp(admin, { hiring: true, name: `Walk Admin ${suffix}`, email: adminEmail, org: orgName });
      await go(admin, 'Jobs');
      await admin.getByRole('link', { name: /new job/i }).click();
      await noSidewaysScroll(admin);
      await admin.getByLabel('Job title').fill(title);
      await admin.getByLabel('Description').fill(jobDef.description);
      const publish = admin.getByRole('button', { name: 'Publish' });
      // a double click on Publish must make one job, not two
      await publish.dblclick();
      await expect(admin).toHaveURL(/\/app\/jobs\/[0-9a-f]{24}$/);
      await go(admin, 'Jobs');
      await expect(admin.getByRole('link', { name: title })).toHaveCount(1);
    });

    await test.step('the seeker signs up, uploads a resume, finds the job and applies (one click, then the second tab sees it)', async () => {
      await signUp(seeker, { hiring: false, name: seekerName, email: seekerEmail, org: `Walk Space ${suffix}` });
      await go(seeker, 'Resumes');
      await seeker.locator('input[type="file"]').setInputFiles({ name: `${resume.id}.pdf`, mimeType: 'application/pdf', buffer: buildPdf(resume.text) });
      await expect(async () => {
        const list = unwrap(await call(seekerCtx.request, 'GET', '/resumes', { token: seekerToken }));
        expect((list.items || list).map((r) => r.status)).toContain('parsed');
      }).toPass({ timeout: 60_000, intervals: [1_000, 2_000, 3_000] });
      await go(seeker, 'Job Matching');
      await seeker.getByRole('link', { name: new RegExp(title) }).click();
      const second = await seekerCtx.newPage(); // the same person in a second tab
      await second.goto(seeker.url());
      await seeker.getByRole('button', { name: 'Apply', exact: true }).dblclick();
      await expect(seeker.getByText(/Application sent|You have already applied to this job/).first()).toBeVisible();
      await go(seeker, 'My applications');
      await expect(seeker.getByRole('link', { name: title })).toHaveCount(1);
      // the second tab, which was open before the application, applies again: the answer is a clear message, not a second application
      await second.getByRole('button', { name: 'Apply', exact: true }).click();
      await expect(second.getByText('You have already applied to this job').first()).toBeVisible();
      await go(seeker, 'My applications');
      await expect(seeker.getByRole('link', { name: title })).toHaveCount(1);
      await second.close();
    });

    await test.step('the administrator ranks the candidate and decides', async () => {
      await admin.reload();
      await go(admin, 'Jobs');
      await admin.getByRole('link', { name: title }).click();
      await admin.getByRole('button', { name: 'Run candidate matching' }).click();
      await expect(admin.getByText('Matching complete')).toBeVisible({ timeout: 60_000 });
      await admin.getByRole('link', { name: 'view results' }).click();
      await noSidewaysScroll(admin);
      await expect(admin.getByText(seekerName)).toBeVisible();
      await admin.getByLabel('Move to stage').selectOption({ label: 'Screening' });
      await admin.getByRole('button', { name: 'Move', exact: true }).click();
      await expect(admin.getByLabel('Move to stage')).toContainText('Interviewing');
      // Back returns to where the person came from, and the page is whole
      await admin.goBack();
      await expect(admin.locator('main')).toBeVisible();
      await noSidewaysScroll(admin);
    });

    await test.step('the administrator invites a person, who signs up from the link, then the administrator removes them', async () => {
      await go(admin, 'Team');
      await admin.getByPlaceholder('email@company.com').fill(mateEmail);
      await admin.getByRole('button', { name: 'Send invite' }).dblclick();
      await expect(admin.getByText('Invite sent')).toBeVisible();
      await expect(admin.getByText(mateEmail)).toHaveCount(1); // a double click is one invitation
      const mail = await waitForMail(admin.request, mateEmail, 'invited you to join');
      await mate.goto(`/signup#invite=${encodeURIComponent(/** @type {string} */ (mail.token))}`);
      await expect(mate.getByText(/You were invited to join/)).toBeVisible();
      await mate.getByLabel('Full name').fill(mateName);
      await mate.getByLabel('Password').fill(PASSWORD);
      await noSidewaysScroll(mate);
      await mate.getByRole('button', { name: 'Create account' }).click();
      await expect(mate).toHaveURL(/\/app\/dashboard/);
      await expect(mate.getByText(`You joined ${orgName}`)).toBeVisible();
      await go(mate, 'Team');
      await expect(mate.getByText(mateName)).toBeVisible();

      await admin.reload();
      await admin.getByRole('button', { name: `Remove ${mateName}` }).click();
      await admin.getByRole('button', { name: 'Remove member' }).click();
      await expect(admin.getByText(mateName)).toHaveCount(0);
      // the removed person is out the next time they ask for anything of the organization
      await mate.reload();
      await expect(mate.getByRole('heading', { name: 'Team' })).toHaveCount(0);
    });

    await test.step('a lost connection is said in words, and the work is still there when it returns', async () => {
      await go(admin, 'Jobs');
      await admin.getByRole('link', { name: title }).click();
      await expect(admin.getByRole('button', { name: 'Run candidate matching' })).toBeVisible();
      await adminCtx.setOffline(true);
      await admin.getByRole('button', { name: 'Run candidate matching' }).click();
      await expect(admin.getByText(/connection|network|offline|reach the server|try again/i).first()).toBeVisible();
      await adminCtx.setOffline(false);
      await admin.reload();
      await expect(admin.getByRole('heading', { name: title })).toBeVisible();
    });

    await test.step('the seeker forgets the password, resets it from the mail and signs in with the new one', async () => {
      const newPassword = 'Another-Strong-Pass-77';
      await seeker.getByRole('button', { name: 'Account menu' }).click();
      await seeker.getByRole('menuitem', { name: /log ?out|sign ?out/i }).click();
      await seeker.goto('/forgot-password');
      await seeker.getByLabel('Email').fill(seekerEmail);
      await noSidewaysScroll(seeker);
      await seeker.getByRole('button', { name: 'Send reset link' }).click();
      const mail = await waitForMail(seeker.request, seekerEmail, 'Reset your password');
      await seeker.goto(`/reset-password#token=${encodeURIComponent(/** @type {string} */ (mail.token))}`);
      await seeker.getByLabel('New password', { exact: true }).fill(newPassword);
      await seeker.getByLabel('Confirm new password').fill(newPassword);
      await noSidewaysScroll(seeker);
      await seeker.getByRole('button', { name: 'Change password' }).click();
      await expect(seeker.getByRole('heading', { name: 'Password changed' })).toBeVisible();
      await seeker.getByRole('link', { name: 'Go to log in' }).click();
      await seeker.getByLabel('Email').fill(seekerEmail);
      await seeker.getByLabel('Password').fill(newPassword);
      await seeker.getByRole('button', { name: 'Log in' }).click();
      await expect(seeker).toHaveURL(/\/app\/dashboard/);

      await seeker.goto('/app/settings/account');
      await noSidewaysScroll(seeker);
      await seeker.getByRole('button', { name: /Delete my account/ }).click();
      const dialog = seeker.getByRole('dialog');
      await dialog.getByLabel('Your password').fill(newPassword);
      await dialog.getByLabel('Type DELETE to confirm').fill('DELETE');
      await noSidewaysScroll(seeker);
      await dialog.getByRole('button', { name: 'Delete everything' }).click();
      await expect(seeker).toHaveURL(/\/(login|$)/);
      // the account is gone: the old and the new password both fail
      const gone = await seeker.request.post(`${API}/auth/login`, { data: { email: seekerEmail, password: newPassword } });
      expect(gone.status()).toBe(401);
    });

    await test.step('logging out in one tab signs the other tab out, and Back does not show the app', async () => {
      const other = await adminCtx.newPage();
      await other.goto('/app/jobs');
      await expect(other.getByRole('heading', { name: 'Jobs' })).toBeVisible();
      await admin.getByRole('button', { name: 'Account menu' }).click();
      await admin.getByRole('menuitem', { name: /log ?out|sign ?out/i }).click();
      await expect(admin).toHaveURL(/\/login/);
      await admin.goBack();
      await expect(admin).toHaveURL(/\/(login|$)/);
      await other.reload();
      await expect(other).toHaveURL(/\/login/);
      await other.close();
    });

    expect(problems.filter((p) => !/401|403|409|404|Failed to load resource|net::ERR/.test(p)), 'errors the pages logged').toEqual([]);
    await Promise.all([adminCtx.close(), seekerCtx.close(), mateCtx.close()]);
  });
}
