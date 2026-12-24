const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
const JOB = '6b2d70f303528f8633909707';
(async () => {
  const r = await launch({ label: 'roles2' }); const { page } = r; await loginAs(r, 'recruiter');
  const statuses = []; page.on('response', (x) => { if (['PATCH', 'POST', 'DELETE'].includes(x.request().method()) && x.status() >= 400) statuses.push(x.request().method() + ' ' + x.url().replace(BASE + '/api/v1', '') + ' ' + x.status()); });
  const diff = async (fn) => { const before = (await page.locator('body').innerText()).split('\n').map((l) => l.trim()).filter(Boolean); await fn(); await page.waitForTimeout(1800); const after = (await page.locator('body').innerText()).split('\n').map((l) => l.trim()).filter(Boolean); return after.filter((l) => !before.includes(l)).slice(0, 4); };
  await page.goto(BASE + '/app/settings/organization'); await settle(page, 700);
  console.log('recruiter saves org settings ->', JSON.stringify(await diff(async () => { await page.getByLabel('Organization name').fill('Hijacked by recruiter'); await page.getByRole('button', { name: 'Save changes' }).click(); })), statuses.join(';'));
  await page.goto(BASE + `/app/jobs/${JOB}`); await settle(page, 700);
  console.log('recruiter closes admin job ->', JSON.stringify(await diff(async () => { await page.getByRole('button', { name: 'Close job' }).click(); const d = page.getByRole('dialog'); if (await d.count()) { console.log('   dialog:', (await d.innerText()).replace(/\s+/g, ' ').slice(0, 120)); await d.getByRole('button').last().click(); } })), statuses.join(';'));
  await page.goto(BASE + `/app/jobs/${JOB}`); await settle(page, 700);
  console.log('job status after:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 90));
  await r.close();
})();
