const { launch, dump, BASE } = require('./lib');
const { loginAs, settle, P } = require('./ui');
const JOB = '6b2d70f303528f8633909707';
const T = (p, n = 380) => p.locator('main').innerText().then((t) => t.replace(/\s+/g, ' ').slice(0, n));
(async () => {
  // Rae (now org_admin) is not useful: use a fresh recruiter by demoting? use hiring manager Hugo = removed. Re-invite Hugo is long; test with Rae after demotion to recruiter.
  const a = await launch({ label: 'roles-admin' }); await loginAs(a, 'admin');
  await a.page.goto(BASE + '/app/team'); await settle(a.page, 800);
  console.log('team now:', (await a.page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 400));
  await a.page.getByRole('combobox', { name: 'Role of Rae Recruiter' }).selectOption('recruiter'); await a.page.getByRole('button', { name: /^Change role of Rae/ }).click(); await a.page.waitForTimeout(400);
  console.log('demote dialog:', (await a.page.getByRole('dialog').innerText()).replace(/\s+/g, ' '));
  await a.page.getByRole('button', { name: 'Change role' }).click(); await settle(a.page, 900);
  await a.close();
  const r = await launch({ label: 'roles-recruiter' }); await loginAs(r, 'recruiter');
  await r.page.goto(BASE + '/app/jobs'); await r.page.locator('select').first().selectOption('open'); await settle(r.page, 900);
  console.log('recruiter jobs list:', await T(r.page));
  await r.page.goto(BASE + `/app/jobs/${JOB}`); await settle(r.page, 900); console.log('recruiter on admin job: buttons', JSON.stringify((await dump(r.page)).buttons.slice(4)), JSON.stringify((await dump(r.page)).links.slice(13)));
  await r.page.goto(BASE + '/app/team'); await settle(r.page, 800); await r.shot('1-team'); console.log('recruiter team page:', await T(r.page, 500));
  await r.page.goto(BASE + '/app/settings/organization'); await settle(r.page, 800); console.log('recruiter org settings:', await T(r.page, 300), JSON.stringify((await dump(r.page)).fields), JSON.stringify((await dump(r.page)).buttons.slice(4)));
  await r.page.goto(BASE + '/app/candidates?jobId=' + JOB); await settle(r.page, 1200); console.log('recruiter candidates:', await T(r.page, 300));
  await r.close();
})();
