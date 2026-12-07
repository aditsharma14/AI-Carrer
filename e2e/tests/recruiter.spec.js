// @ts-check
const { test, expect } = require('@playwright/test');
const { API, PASSWORD, tag, uniqueEmail, syntheticResume, syntheticJob, buildPdf, call, unwrap } = require('./support');

// The recruiter path: sign up as a hiring account, create a job in the form, then rank the candidates who applied. A candidate has to
// exist for ranking to show anything, so one is made through the API (sign up, upload the synthetic resume, apply); the recruiter's own
// steps are all in the browser. The product has no screen that opens a draft, so that one step is a PATCH, marked below.
test('a recruiter creates a job and ranks the candidates who applied', async ({ page, request }) => {
  const suffix = tag();
  const jobDef = syntheticJob();
  const title = `${jobDef.title} ${suffix}`;
  const resume = syntheticResume();
  const candidateName = `Cand ${suffix}`;
  // The access token lives only in the page's memory; take it from the app's own authenticated requests.
  let recruiterToken = '';
  page.on('request', (r) => {
    const auth = r.headers().authorization;
    if (auth && r.url().startsWith(API)) recruiterToken = auth.replace(/^Bearer /, '');
  });

  await test.step('sign up as a hiring account', async () => {
    await page.goto('/signup');
    await page.getByRole('button', { name: "I'm hiring" }).click();
    await page.getByLabel('Full name').fill('Test Recruiter');
    await page.getByLabel('Email').fill(uniqueEmail('recruiter'));
    await page.getByLabel('Company name').fill(`Acme ${suffix}`);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/app\/dashboard/);
  });

  let jobId;
  await test.step('create a job in the form', async () => {
    await page.getByRole('link', { name: 'Jobs', exact: true }).click();
    await page.getByRole('link', { name: /new job|post a job|create/i }).click();
    await expect(page).toHaveURL(/\/app\/jobs\/new$/);
    await page.getByLabel('Job title').fill(title);
    await page.getByLabel('Description').fill(jobDef.description);
    await page.getByRole('button', { name: 'Save job posting' }).click();
    await expect(page).toHaveURL(/\/app\/jobs\/[0-9a-f]{24}$/);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    jobId = page.url().split('/').pop();
  });

  await test.step('(through the API) open the job and let a candidate apply with the synthetic resume', async () => {
    expect(recruiterToken, 'the page made no authenticated API call to take the token from').toBeTruthy();
    await call(request, 'PATCH', `/jobs/${jobId}`, { token: recruiterToken, data: { status: 'open' } });

    const seeker = unwrap(await call(request, 'POST', '/auth/signup', { data: { name: candidateName, email: uniqueEmail('candidate'), password: PASSWORD, organizationName: `Cand Workspace ${suffix}`, role: 'seeker' } }));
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
