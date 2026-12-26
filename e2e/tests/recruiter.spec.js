// @ts-check
const { test, expect } = require('@playwright/test');
const { PASSWORD, tag, uniqueEmail, syntheticResume, syntheticJob, buildPdf, call, unwrap, signUpAndLogIn, logInAfterSignUp } = require('./support');

// The recruiter path: sign up as a hiring account, create and publish a job in the form, then rank the candidates who applied. A
// candidate has to exist for ranking to show anything, so one is made through the API (sign up, upload the synthetic resume, apply);
// the recruiter's own steps are all in the browser. (journeys.spec.js has the seeker's side in a browser too.)
test('a recruiter creates a job and ranks the candidates who applied', async ({ page, request }) => {
  const suffix = tag();
  const jobDef = syntheticJob();
  const title = `${jobDef.title} ${suffix}`;
  const resume = syntheticResume();
  const candidateName = `Cand ${suffix}`;
  await test.step('sign up as a hiring account', async () => {
    await page.goto('/signup');
    await page.getByRole('button', { name: "I'm hiring" }).click();
    await page.getByLabel('Full name').fill('Test Recruiter');
    const recruiterEmail = uniqueEmail('recruiter');
    await page.getByLabel('Email').fill(recruiterEmail);
    await page.getByLabel('Company name').fill(`Acme ${suffix}`);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await logInAfterSignUp(page, expect, recruiterEmail);
  });

  let jobId;
  await test.step('create and publish a job in the form', async () => {
    await page.getByRole('link', { name: 'Jobs', exact: true }).first().click();
    await page.getByRole('link', { name: /new job/i }).click();
    await expect(page).toHaveURL(/\/app\/jobs\/new$/);
    await page.getByLabel('Job title').fill(title);
    await page.getByLabel('Description').fill(jobDef.description);
    await page.getByRole('button', { name: 'Publish' }).click();
    await expect(page).toHaveURL(/\/app\/jobs\/[0-9a-f]{24}$/);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    jobId = page.url().split('/').pop();
  });

  await test.step('(through the API) let a candidate apply with the synthetic resume', async () => {
    const seeker = await signUpAndLogIn(request, { name: candidateName, email: uniqueEmail('candidate'), password: PASSWORD, organizationName: `Cand Workspace ${suffix}`, role: 'seeker' });
    const uploaded = unwrap(await call(request, 'POST', '/resumes/upload', { token: seeker.accessToken, multipart: { resume: { name: `${resume.id}.pdf`, mimeType: 'application/pdf', buffer: buildPdf(resume.text) } } }));
    expect(uploaded).toBeTruthy();
    // let the worker finish parsing first, so the ranking has the resume's skills to work with
    await expect(async () => {
      const list = unwrap(await call(request, 'GET', '/resumes', { token: seeker.accessToken }));
      const items = list.items || list;
      expect(items.map((r) => r.status)).toContain('parsed');
    }).toPass({ timeout: 60_000, intervals: [1_000, 2_000, 3_000] });
    await call(request, 'POST', `/jobs/${jobId}/apply`, { token: seeker.accessToken });
  });

  await test.step('run candidate matching and wait for it to finish', async () => {
    await page.reload();
    await page.getByRole('button', { name: 'Run candidate matching' }).click();
    await expect(page.getByText('Matching complete')).toBeVisible({ timeout: 60_000 });
  });

  await test.step('see the candidate in the ranked list', async () => {
    await page.getByRole('link', { name: 'view results' }).click();
    await expect(page).toHaveURL(/\/app\/candidates\?jobId=/);
    await expect(page.getByText(candidateName)).toBeVisible();
  });
});
