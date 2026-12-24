const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const a = await launch({ label: 'wd-admin' }); await loginAs(a, 'admin');
  await a.page.goto(BASE + '/app/team'); await settle(a.page, 700);
  await a.page.getByRole('combobox', { name: 'Role of Rae Recruiter' }).selectOption('org_admin'); await a.page.getByRole('button', { name: /^Change role of Rae/ }).click(); await a.page.getByRole('button', { name: 'Change role' }).click(); await settle(a.page, 900);
  const r = await launch({ label: 'wd-rae' }); await loginAs(r, 'recruiter');
  await r.page.goto(BASE + '/app/team'); await settle(r.page, 700);
  for (const e of ['wd1', 'wd2']) { await r.page.locator('input[name=email]').fill(`${e}-${Date.now()}@p2.example.com`); await r.page.getByRole('button', { name: 'Send invite' }).click(); await r.page.waitForTimeout(1200); }
  await a.page.reload(); await settle(a.page, 900);
  await a.page.getByRole('combobox', { name: 'Role of Rae Recruiter' }).selectOption('recruiter'); await a.page.getByRole('button', { name: /^Change role of Rae/ }).click(); await a.page.waitForTimeout(500); await a.shot('1-demote-dialog');
  console.log('demote dialog:', (await a.page.getByRole('dialog').innerText()).replace(/\s+/g, ' '));
  await a.page.getByRole('button', { name: 'Change role' }).click(); await settle(a.page, 1200);
  console.log('pending list after demotion:', (await a.page.locator('main').innerText()).replace(/\s+/g, ' ').match(/Pending invitations[^]*?(?=Name Email|$)/)?.[0]?.slice(0, 200) ?? 'none shown');
  await a.close(); await r.close();
})();
