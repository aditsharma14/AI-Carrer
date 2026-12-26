// @ts-check
const { test, expect } = require('@playwright/test');
const { PASSWORD, tag, uniqueEmail, syntheticJob, call, unwrap, waitForMail, captureToken, signUpAndLogIn, logInAfterSignUp } = require('./support');

// Journeys that follow a change through to the person who feels it: an invitation link, a withdrawal, a closed job, the bell, a role change.
// Each step the journey is about is done on a screen; the API is used only for what is not the subject (a resume, an open job, moving the
// application to the next stage) and to read the mail the stack sent (Mailpit).
const WEB = process.env.E2E_WEB_URL || 'http://localhost:8080';

async function signUp(page, { role, name, email, orgField, orgName, hash = '' }) {
  await page.goto(`/signup${hash}`);
  if (hash) {
    // An invitation link: the page names the organization, fills in the address, and asks for neither a role nor a workspace name (P2-13).
    await expect(page.getByText(/You were invited to join/)).toBeVisible();
    await expect(page.getByLabel('Email')).toHaveValue(email);
    await page.getByLabel('Full name').fill(name);
  } else {
    await page.getByRole('button', { name: role === 'hiring' ? "I'm hiring" : "I'm job seeking" }).click();
    await page.getByLabel('Full name').fill(name);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel(orgField).fill(orgName);
  }
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  // An invitation signup keeps the session; any other new address is told to check the email and signs in (CAR-4).
  if (!hash) await logInAfterSignUp(page, expect, email);
  await expect(page).toHaveURL(/\/app\/dashboard/);
}

const MANUAL_RESUME = {
  title: 'Journey resume',
  summary: 'Backend engineer',
  skills: ['node.js', 'mongodb', 'react'],
  experience: [{ title: 'Engineer', company: 'Acme', startDate: '2021' }],
  education: [],
};

// A hiring account that has signed up on screen and has one open job (made through the API: creating a job is not what these journeys are about),
// and a seeker who has signed up on screen and has a resume.
async function world(browser, page, suffix) {
  const jobDef = syntheticJob();
  const title = `${jobDef.title} ${suffix}`;
  await signUp(page, { role: 'hiring', name: `Rec ${suffix}`, email: uniqueEmail('rec'), orgField: 'Company name', orgName: `Hire Co ${suffix}` });
  const recruiter = captureToken(page);
  await page.getByRole('link', { name: 'Jobs', exact: true }).first().click(); // a request that carries the token
  await expect.poll(() => recruiter.token).not.toBe('');
  const job = unwrap(await call(page.request, 'POST', '/jobs', { token: recruiter.token, data: { title, description: jobDef.description, status: 'open' } }));

  const seekerContext = await browser.newContext({ baseURL: WEB });
  const seekerPage = await seekerContext.newPage();
  await signUp(seekerPage, { role: 'seeking', name: `Cand ${suffix}`, email: uniqueEmail('cand'), orgField: 'Workspace name (optional)', orgName: `Cand Space ${suffix}` });
  const seeker = captureToken(seekerPage);
  await seekerPage.getByRole('link', { name: 'Resumes', exact: true }).first().click();
  await expect.poll(() => seeker.token).not.toBe('');
  unwrap(await call(seekerPage.request, 'POST', '/resumes', { token: seeker.token, data: MANUAL_RESUME }));
  await seekerPage.reload(); // the page read the resume list before the resume existed
  return { title, job, recruiter, seeker, seekerPage, seekerContext };
}

async function applyOnScreen(seekerPage, title) {
  await seekerPage.getByRole('link', { name: 'Job Matching' }).first().click();
  await seekerPage.getByRole('link', { name: new RegExp(title) }).click();
  await seekerPage.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(seekerPage.getByText('Application sent')).toBeVisible();
}

test('a seeker is told by the bell that their application moved, then withdraws it', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { title, job, recruiter, seeker, seekerPage, seekerContext } = await world(browser, page, tag());
  await applyOnScreen(seekerPage, title);

  await test.step('the recruiter moves the application and the seeker finds it in the bell', async () => {
    const mine = unwrap(await call(seekerPage.request, 'GET', '/applications', { token: seeker.token }));
    const application = mine.items[0];
    await call(page.request, 'PATCH', `/jobs/${job.id}/applications/${application.id}/status`, { token: recruiter.token, data: { status: 'screening' } });
    await expect(async () => {
      await seekerPage.reload();
      await seekerPage.getByRole('button', { name: /Notifications, \d+ unread/ }).click();
      await expect(seekerPage.getByText(`Your application to ${title} is now Screening.`)).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 60_000, intervals: [2_000, 3_000, 5_000] });
  });

  await test.step('the seeker withdraws it from My applications, after a confirmation', async () => {
    await seekerPage.keyboard.press('Escape');
    await seekerPage.getByRole('link', { name: 'My applications' }).first().click();
    await seekerPage.getByRole('button', { name: `Withdraw application to ${title}` }).click();
    await seekerPage.getByRole('dialog').getByRole('button', { name: 'Withdraw application' }).click();
    await expect(seekerPage.getByText('Application withdrawn')).toBeVisible();
    await expect(seekerPage.getByRole('button', { name: `Withdraw application to ${title}` })).toHaveCount(0);
    await seekerPage.reload();
    await expect(seekerPage.getByRole('list', { name: `History of ${title}` })).toContainText('Withdrawn');
  });

  await seekerContext.close();
});

test('a recruiter closes a job and a seeker can no longer find it', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const { title, job, seekerPage, seekerContext } = await world(browser, page, tag());

  await test.step('the seeker finds the open job in Job Matching', async () => {
    await seekerPage.getByRole('link', { name: 'Job Matching' }).first().click();
    await expect(seekerPage.getByRole('link', { name: new RegExp(title) })).toBeVisible();
  });

  await test.step('the recruiter closes it on the job page, after a confirmation', async () => {
    await page.goto(`/app/jobs/${job.id}`);
    await page.getByRole('button', { name: 'Close job' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Close job' }).click();
    await expect(page.getByRole('button', { name: 'Reopen job' })).toBeVisible();
  });

  await test.step('the seeker no longer finds it, and cannot open or apply to it', async () => {
    await seekerPage.reload();
    await expect(seekerPage.getByRole('heading', { name: 'Job Matching' })).toBeVisible();
    await expect(seekerPage.getByRole('link', { name: new RegExp(title) })).toHaveCount(0);
    await seekerPage.goto(`/app/job-matching/${job.id}`);
    await expect(seekerPage.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0);
  });

  await seekerContext.close();
});

test('an invitation link signs a new person up into the organization, and an administrator changes their role', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const suffix = tag();
  const adminOrg = `Invite Co ${suffix}`;
  const mateEmail = uniqueEmail('newhire');
  const mateName = `Hire ${suffix}`;
  const mateContext = await browser.newContext({ baseURL: WEB });
  const matePage = await mateContext.newPage();

  await test.step('the administrator invites an address that has no account, on the Team page', async () => {
    await signUp(page, { role: 'hiring', name: `Admin ${suffix}`, email: uniqueEmail('admin'), orgField: 'Company name', orgName: adminOrg });
    await page.getByRole('link', { name: 'Team', exact: true }).first().click();
    await page.getByPlaceholder('email@company.com').fill(mateEmail);
    await page.getByRole('button', { name: 'Send invite' }).click();
    await expect(page.getByText('Invite sent')).toBeVisible();
  });

  await test.step('the person opens the link in the email and signs up; they are in the organization without accepting', async () => {
    const mail = await waitForMail(page.request, mateEmail, 'invited you to join');
    expect(mail.token).toBeTruthy();
    await signUp(matePage, { role: 'seeking', name: mateName, email: mateEmail, orgField: 'Workspace name (optional)', orgName: `Own Space ${suffix}`, hash: `#invite=${encodeURIComponent(/** @type {string} */ (mail.token))}` });
    // The app opens in the organization just joined and says so (P2-03); no switching is needed.
    await expect(matePage.getByText(`You joined ${adminOrg}`)).toBeVisible();
    await expect(matePage.getByRole('button', { name: adminOrg })).toBeVisible();
    await matePage.getByRole('link', { name: 'Team', exact: true }).first().click();
    await expect(matePage.getByText(mateName)).toBeVisible();
  });

  await test.step('the administrator changes their role on the Team page', async () => {
    await page.reload();
    const select = page.getByRole('combobox', { name: `Role of ${mateName}` });
    await expect(select).toHaveValue('recruiter');
    await select.selectOption('hiring_manager');
    await page.getByRole('button', { name: new RegExp('^Change role of ' + mateName) }).click();
    // Choosing is not saving: the dialog names the person and both roles, and only "Change role" sends it (ADR 0041).
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(mateName);
    await expect(dialog).toContainText('from Recruiter to Hiring Manager');
    await dialog.getByRole('button', { name: 'Change role' }).click();
    await expect(page.getByText('Role changed')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('combobox', { name: `Role of ${mateName}` })).toHaveValue('hiring_manager');
  });

  await test.step('the new role is what the person sees on their next page load', async () => {
    await matePage.reload();
    await expect(matePage.getByText('hiring manager', { exact: true })).toBeVisible();
  });

  await mateContext.close();
});
