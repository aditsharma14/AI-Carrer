const fs = require('fs');
const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
async function probe(s, name, method, pattern, trigger, status = 500) {
  const { page } = s;
  let hit = 0;
  const handler = (r) => { if (r.request().method() === method) { hit++; return r.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ code: status === 500 ? 'INTERNAL' : 'UNKNOWN', message: 'boom', requestId: 'x' }) }); } return r.continue(); };
  await page.route(pattern, handler);
  const before = (await page.locator('body').innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
  try { await trigger(); } catch (e) { console.log(`${name.padEnd(28)} TRIGGER-ERROR ${e.message.split('\n')[0].slice(0, 90)}`); await page.unroute(pattern, handler); return; }
  await page.waitForTimeout(1800);
  const after = (await page.locator('body').innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
  const added = after.filter((l) => !before.includes(l)).slice(0, 3);
  console.log(`${name.padEnd(28)} hit=${hit} ${added.length ? 'SHOWS: ' + JSON.stringify(added) : 'SILENT'}`);
  await page.unroute(pattern, handler);
}
(async () => {
  // ---- admin
  let s = await launch({ label: 'silent-a' }); let page = s.page;
  await loginAs(s, 'admin');
  await page.goto(BASE + '/app/team'); await settle(page, 700);
  await probe(s, 'invite a teammate', 'POST', '**/organizations/invites', async () => { await page.locator('input[name=email]').fill('x@p2.example.com'); await page.getByRole('button', { name: 'Send invite' }).click(); });
  await page.goto(BASE + '/app/settings/organization'); await settle(page, 700);
  await probe(s, 'org settings save', 'PATCH', '**/organizations/settings', async () => { await page.getByLabel('Organization name').fill('Another name'); await page.getByRole('button', { name: 'Save changes' }).click(); });
  await page.goto(BASE + '/app/settings/profile'); await settle(page, 700);
  await probe(s, 'profile save', 'PATCH', '**/users/me', async () => { await page.getByLabel('Name', { exact: true }).fill('Zed Name'); await page.getByRole('button', { name: 'Save changes' }).click(); });
  await probe(s, 'change password', 'POST', '**/users/me/password', async () => { await page.getByLabel('Current password').fill('Correct-Horse-Battery-9'); await page.getByLabel('New password', { exact: true }).fill('Another-Long-Pass-1'); await page.getByLabel('Confirm new password').fill('Another-Long-Pass-1'); await page.getByRole('button', { name: 'Update password' }).click(); });
  await page.goto(BASE + '/app/jobs/new'); await settle(page, 700);
  await probe(s, 'create job (publish)', 'POST', '**/api/v1/jobs', async () => { await page.getByLabel('Job title').fill('X job'); await page.getByLabel('Description').fill('A description that is long enough to be valid for the job form, with words.'); await page.getByRole('button', { name: 'Publish' }).click(); });
  await probe(s, 'create job (draft)', 'POST', '**/api/v1/jobs', async () => { await page.getByRole('button', { name: 'Save as draft' }).click(); });
  await page.goto(BASE + '/app/jobs/6b2d0abc59bc62f6e44c6877/edit'); await settle(page, 700);
  await probe(s, 'update job', 'PATCH', '**/api/v1/jobs/*', async () => { await page.getByLabel('Job title').fill('Edited title'); await page.getByRole('button', { name: 'Save changes' }).click(); });
  await page.goto(BASE + '/app/jobs/6b2d0abc59bc62f6e44c6877'); await settle(page, 700);
  await probe(s, 'close job', 'PATCH', '**/api/v1/jobs/*', async () => { await page.getByRole('button', { name: 'Close job' }).click(); const d = page.getByRole('dialog'); if (await d.count()) await d.getByRole('button').last().click(); });
  await probe(s, 'run matching', 'POST', '**/jobs/*/match', async () => { await page.getByRole('button', { name: 'Run candidate matching' }).click(); });
  await s.close();
  // ---- seeker
  s = await launch({ label: 'silent-s' }); page = s.page;
  await loginAs(s, 'seeker');
  await page.goto(BASE + '/app/job-matching'); await settle(page, 1000);
  await page.getByText('Frontend Developer (React)').first().click(); await settle(page, 800);
  await probe(s, 'apply to job', 'POST', '**/jobs/*/apply', async () => { await page.getByRole('button', { name: 'Apply' }).click(); });
  await page.goto(BASE + '/app/resumes/new'); await settle(page, 700);
  await probe(s, 'create manual resume', 'POST', '**/api/v1/resumes', async () => { await page.getByLabel('Resume name').fill('Manual one'); await page.getByRole('button', { name: 'Save resume' }).click(); });
  await page.goto(BASE + '/app/resumes'); await settle(page, 700);
  await probe(s, 'upload resume', 'POST', '**/resumes/upload', async () => { await page.locator('input[type=file]').setInputFiles('resume.pdf'); });
  await page.getByText('resume.pdf').first().click(); await settle(page, 900);
  await probe(s, 'delete resume', 'DELETE', '**/api/v1/resumes/*', async () => { await page.getByRole('button', { name: 'Delete' }).first().click(); const d = page.getByRole('dialog'); if (await d.count()) await d.getByRole('button', { name: /delete/i }).last().click(); });
  await page.goto(BASE + '/app/interview/mock'); await settle(page, 700);
  await probe(s, 'start mock interview', 'POST', '**/interviews/mock-sessions', async () => { await page.getByPlaceholder(/Target role/).fill('Product Manager'); await page.getByRole('button', { name: /start/i }).first().click(); });
  await page.goto(BASE + '/app/skill-gap'); await settle(page, 700);
  await probe(s, 'skill gap analyze', 'POST', '**/api/v1/**', async () => { await page.getByPlaceholder(/Target role/).fill('Senior Frontend Engineer'); await page.getByRole('button', { name: /analy|run|find/i }).first().click(); });
  await s.close();
})();
