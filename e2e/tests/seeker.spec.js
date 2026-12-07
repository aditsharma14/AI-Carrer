// @ts-check
const { test, expect } = require('@playwright/test');
const { API, PASSWORD, tag, uniqueEmail, syntheticResume, buildPdf, seedOpenJob, call, unwrap, settled } = require('./support');

// The seeker path in a real browser against the real stack: sign up, upload a synthetic resume (the queued parse runs in the worker),
// see an open job among the matches, and approve a goal the coach proposes. AI is the stub provider.
test('a job seeker signs up, uploads a resume, sees matches and approves a coach goal', async ({ page, request }) => {
  const suffix = tag();
  const job = await seedOpenJob(request, suffix); // an open role from another organization for the seeker to be matched against
  const resume = syntheticResume();
  const goal = `Become a staff engineer ${suffix}`;
  // The access token lives only in the page's memory; take it from the app's own authenticated requests.
  let token = '';
  page.on('request', (r) => {
    const auth = r.headers().authorization;
    if (auth && r.url().startsWith(API)) token = auth.replace(/^Bearer /, '');
  });

  await test.step('sign up as a job seeker', async () => {
    await page.goto('/signup');
    await page.getByRole('button', { name: "I'm job seeking" }).click();
    await page.getByLabel('Full name').fill('Test Seeker');
    await page.getByLabel('Email').fill(uniqueEmail('seeker'));
    await page.getByLabel('A name for your workspace').fill(`Seeker Workspace ${suffix}`);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/app\/dashboard/);
  });

  await test.step('upload the synthetic resume and wait for the worker to parse it', async () => {
    await page.getByRole('link', { name: 'Resumes', exact: true }).first().click();
    await expect(page).toHaveURL(/\/app\/resumes$/);
    await page.locator('input[type="file"]').setInputFiles({ name: `${resume.id}.pdf`, mimeType: 'application/pdf', buffer: buildPdf(resume.text) });
    // The queue and the worker move the resume from "processing" to "parsed". Poll the API for that (a page reload per poll would also
    // count against the auth rate limit), then reload once and see the status on screen.
    await expect(async () => {
      const list = unwrap(await call(request, 'GET', '/resumes', { token }));
      expect((list.items || list).map((r) => r.status)).toContain('parsed');
    }).toPass({ timeout: 60_000, intervals: [1_000, 2_000, 3_000] });
    await page.reload();
    await expect(page.getByText('parsed', { exact: true })).toBeVisible();
  });

  await test.step('see the open job among the matches', async () => {
    await page.getByRole('link', { name: 'Job Matching' }).first().click();
    await expect(page.getByRole('heading', { name: 'Job Matching' })).toBeVisible();
    await expect(page.getByRole('link', { name: new RegExp(job.title) })).toBeVisible();
  });

  await test.step('ask the coach to save a goal, then approve it', async () => {
    await page.getByRole('link', { name: 'Career Coach' }).first().click();
    await expect(page.getByRole('heading', { name: 'Career coach' })).toBeVisible();
    await settled(page); // see settled() in support.js: typing during the page transition loses the conversation
    await page.getByLabel('Your message').fill(`Save my goal: ${goal}`);
    await page.getByRole('button', { name: 'Send' }).click();
    const approval = page.getByRole('group', { name: 'Approval needed' });
    await expect(approval).toContainText(goal);
    await approval.getByRole('button', { name: 'Approve' }).click();
    await expect(approval).toBeHidden();
    await expect(page.getByRole('log', { name: 'Conversation with the career coach' })).toContainText('I saved that goal');
  });
});
