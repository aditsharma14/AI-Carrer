// @ts-check
const { test, expect } = require('@playwright/test');
const { API, PASSWORD, tag, uniqueEmail, syntheticResume, syntheticJob, buildPdf, call, unwrap, waitForMail, signUpAndLogIn, logInAfterSignUp } = require('./support');

// Two journeys, each with two people in two browsers, and no API shortcut for any step the journey is about. The API is used only to WAIT
// (for the worker to parse the resume) and nowhere to do what a person would do on a screen.
const WEB = process.env.E2E_WEB_URL || 'http://localhost:8080';

async function signUp(page, { role, name, email, orgField, orgName }) {
  await page.goto('/signup');
  await page.getByRole('button', { name: role === 'hiring' ? "I'm hiring" : "I'm job seeking" }).click();
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel(orgField).fill(orgName);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await logInAfterSignUp(page, expect, email); // real email is connected: the page says to check it, and the person signs in
}

test('a recruiter publishes a job, a seeker finds it and applies, the recruiter moves the application, the seeker sees it', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const suffix = tag();
  const jobDef = syntheticJob();
  const title = `${jobDef.title} ${suffix}`;
  const resume = syntheticResume();
  const candidateName = `Cand ${suffix}`;
  const seekerContext = await browser.newContext({ baseURL: WEB });
  const seekerPage = await seekerContext.newPage();
  let seekerToken = '';
  seekerPage.on('request', (r) => {
    const auth = r.headers().authorization;
    if (auth && r.url().startsWith(API)) seekerToken = auth.replace(/^Bearer /, '');
  });

  await test.step('the recruiter signs up and publishes a job from the form', async () => {
    await signUp(page, { role: 'hiring', name: 'Journey Recruiter', email: uniqueEmail('recruiter'), orgField: 'Company name', orgName: `Acme ${suffix}` });
    await page.getByRole('link', { name: 'Jobs', exact: true }).first().click();
    await page.getByRole('link', { name: /new job/i }).click();
    await page.getByLabel('Job title').fill(title);
    await page.getByLabel('Description').fill(jobDef.description);
    await page.getByRole('button', { name: 'Publish' }).click();
    await expect(page).toHaveURL(/\/app\/jobs\/[0-9a-f]{24}$/);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    // a published job offers to be closed; a draft would offer to be published
    await expect(page.getByRole('button', { name: 'Close job' })).toBeVisible();
  });

  await test.step('the seeker signs up and uploads a resume', async () => {
    await signUp(seekerPage, { role: 'seeking', name: candidateName, email: uniqueEmail('candidate'), orgField: 'Workspace name (optional)', orgName: `Cand Workspace ${suffix}` });
    await seekerPage.getByRole('link', { name: 'Resumes', exact: true }).first().click();
    await seekerPage.locator('input[type="file"]').setInputFiles({ name: `${resume.id}.pdf`, mimeType: 'application/pdf', buffer: buildPdf(resume.text) });
    await expect(async () => {
      const list = unwrap(await call(seekerContext.request, 'GET', '/resumes', { token: seekerToken }));
      expect((list.items || list).map((r) => r.status)).toContain('parsed');
    }).toPass({ timeout: 60_000, intervals: [1_000, 2_000, 3_000] });
  });

  await test.step('the seeker finds the published job and applies on the page', async () => {
    await seekerPage.getByRole('link', { name: 'Job Matching' }).first().click();
    await expect(seekerPage.getByRole('heading', { name: 'Job Matching' })).toBeVisible();
    await seekerPage.getByRole('link', { name: new RegExp(title) }).click();
    await seekerPage.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(seekerPage.getByText('Application sent')).toBeVisible();
  });

  await test.step('the recruiter ranks the candidate and moves the application to Screening', async () => {
    await page.reload();
    await page.getByRole('button', { name: 'Run candidate matching' }).click();
    await expect(page.getByText('Matching complete')).toBeVisible({ timeout: 60_000 });
    await page.getByRole('link', { name: 'view results' }).click();
    await expect(page.getByText(candidateName)).toBeVisible();
    await page.getByLabel('Move to stage').selectOption({ label: 'Screening' });
    await page.getByRole('button', { name: 'Move', exact: true }).click();
    // from Screening the next stages are Interviewing and Rejected, so this option is there only once the move was saved
    await expect(page.getByLabel('Move to stage')).toContainText('Interviewing');
  });

  await test.step('the seeker sees the new status and the history in My applications', async () => {
    await seekerPage.getByRole('link', { name: 'My applications' }).first().click();
    await expect(seekerPage.getByRole('heading', { name: 'My applications' })).toBeVisible();
    await expect(seekerPage.getByRole('link', { name: title })).toBeVisible();
    // reload once in case the page was opened before the move was committed
    await seekerPage.reload();
    const history = seekerPage.getByRole('list', { name: `History of ${title}` });
    await expect(history).toContainText('Applied');
    await expect(history).toContainText('Screening');
  });

  await seekerContext.close();
});

test('an administrator invites a teammate, the teammate accepts and opens the workspace', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const suffix = tag();
  const adminOrg = `Team Co ${suffix}`;
  const mateOrg = `Mate Space ${suffix}`;
  const mateEmail = uniqueEmail('teammate');
  const mateName = `Mate ${suffix}`;
  const mateContext = await browser.newContext({ baseURL: WEB });
  const matePage = await mateContext.newPage();

  await test.step('both sign up', async () => {
    await signUp(page, { role: 'hiring', name: `Admin ${suffix}`, email: uniqueEmail('admin'), orgField: 'Company name', orgName: adminOrg });
    await signUp(matePage, { role: 'seeking', name: mateName, email: mateEmail, orgField: 'Workspace name (optional)', orgName: mateOrg });
  });

  await test.step('the teammate confirms the address from the email (an invitation is shown only to a verified address)', async () => {
    const mail = await waitForMail(page.request, mateEmail, 'Confirm your email address');
    await matePage.goto(`/verify-email#token=${encodeURIComponent(/** @type {string} */ (mail.token))}`);
    await expect(matePage.getByRole('heading', { name: 'Email confirmed' })).toBeVisible();
  });

  await test.step('the administrator invites the teammate on the Team page', async () => {
    await page.getByRole('link', { name: 'Team', exact: true }).first().click();
    await page.getByPlaceholder('email@company.com').fill(mateEmail);
    await page.getByRole('button', { name: 'Send invite' }).click();
    await expect(page.getByText('Invite sent')).toBeVisible();
  });

  await test.step('the teammate sees the invitation and accepts it', async () => {
    await matePage.goto('/app/invitations');
    await expect(matePage.getByRole('heading', { name: 'Invitations' })).toBeVisible();
    await expect(matePage.getByText(adminOrg, { exact: true })).toBeVisible();
    await matePage.getByRole('button', { name: `Accept invitation from ${adminOrg}` }).click();
    await expect(matePage.getByText(`You joined ${adminOrg}`)).toBeVisible();
  });

  await test.step('the teammate opens the new workspace and works in it', async () => {
    // Accepting an invitation opens the organization just joined (P2-03); no switching is needed.
    await expect(matePage.getByRole('button', { name: adminOrg, exact: true })).toBeVisible();
    await matePage.getByRole('link', { name: 'Team', exact: true }).first().click();
    await expect(matePage.getByText(mateName)).toBeVisible();
    await expect(matePage.getByText(`Admin ${suffix}`)).toBeVisible();
  });

  await mateContext.close();
});
