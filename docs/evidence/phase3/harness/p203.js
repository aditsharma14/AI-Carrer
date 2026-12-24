const { launch, dump, BASE, PASSWORD, tag } = require('./lib'); const { loginAs, settle } = require('./ui'); const { mailTo } = require('./personas');
(async () => {
  const a = await launch({ label: 'p203-admin' }); await loginAs(a, 'admin'); await a.page.goto(BASE + '/app/team'); await settle(a.page, 700);
  const email = `late-${tag()}@p2.example.com`; await a.page.locator('input[name=email]').fill(email); await a.page.locator('select').first().selectOption('recruiter'); await a.page.getByRole('button', { name: 'Send invite' }).click(); await settle(a.page, 1200);
  const mail = await mailTo(email, ''); const link = /https?:\/\/\S+#invite=\S+/.exec(mail.Text)[0].replace(/^https?:\/\/[^/]+/, BASE);
  const p = await launch({ label: 'p203-new' }); await p.page.goto(link); await settle(p.page, 1000);
  await p.page.getByLabel('Full name').fill('Lena Late'); await p.page.getByLabel('Password').fill(PASSWORD); await p.page.getByRole('button', { name: 'Create account' }).click();
  await p.page.waitForURL(/\/app/); await settle(p.page, 1800); await p.shot('1-landed');
  console.log('P2-03 invited person lands: url', p.page.url(), '| header org:', (await p.page.locator('header').innerText()).replace(/\s+/g, ' ').slice(0, 40), '| toast:', (await p.page.locator('[role=status]').allInnerTexts()).join('|'), '| nav:', (await dump(p.page)).links.slice(1, 11).join(','));
  // a later login on a NEW browser (no remembered choice)
  const q = await launch({ label: 'p203-newdevice' }); await q.page.goto(BASE + '/login'); await q.page.getByLabel('Email').fill(email); await q.page.getByLabel('Password').fill(PASSWORD); await q.page.getByRole('button', { name: /log in/i }).click(); await q.page.waitForURL(/\/app/); await settle(q.page, 1500); await q.shot('1-login-new-browser');
  console.log('NEW-1 same person, login on a browser that has never seen them: header org:', (await q.page.locator('header').innerText()).replace(/\s+/g, ' ').slice(0, 40), '| nav:', (await dump(q.page)).links.slice(1, 8).join(','));
  await a.close(); await p.close(); await q.close();
})();
