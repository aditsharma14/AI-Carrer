const { launch, dump, BASE, PASSWORD } = require('./lib');
const { loginAs, settle, P } = require('./ui');
const { mailTo } = require('./personas');
(async () => {
  const a = await launch({ label: 'inv2-admin' }); const k = await launch({ label: 'inv2-sam' });
  await loginAs(a, 'admin'); await loginAs(k, 'seeker');
  await a.page.goto(BASE + '/app/team'); await settle(a.page, 700);
  await a.page.locator('input[name=email]').fill(P.seeker.email); await a.page.locator('select').first().selectOption('interviewer');
  await a.page.getByRole('button', { name: 'Send invite' }).click(); await settle(a.page, 1200);
  console.log('admin toast:', (await a.page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'));
  console.log('admin pending list:', (await a.page.locator('main').innerText()).replace(/\s+/g, ' ').match(/Pending[^]*/i)?.[0]?.slice(0, 200));
  await k.page.goto(BASE + '/app/invitations'); await settle(k.page, 1000); await k.shot('1-unverified');
  console.log('sam (unverified) invitations page:', (await k.page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 300));
  // verify email
  await k.page.goto(BASE + '/app/settings/account'); await settle(k.page, 700);
  await k.page.getByRole('button', { name: 'Send verification email' }).click(); await settle(k.page, 800);
  console.log('verify toast:', (await k.page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'));
  const mail = await mailTo(P.seeker.email, 'onfirm'); const link = /https?:\/\/\S+#token=\S+/.exec(mail.Text)?.[0];
  console.log('verify mail:', mail.Subject, link ? 'link ok' : 'NO LINK');
  await k.page.goto(link.replace(/^https?:\/\/[^/]+/, BASE)); await settle(k.page, 1500); await k.shot('2-verified');
  console.log('after verify link:', k.page.url(), (await k.page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 250));
  await k.page.goto(BASE + '/app/invitations'); await settle(k.page, 1200); await k.shot('3-invitations');
  console.log('invitations now:', (await k.page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 300), JSON.stringify((await dump(k.page)).buttons.slice(4)));
  await k.page.getByRole('button', { name: /accept/i }).first().click(); await settle(k.page, 1500); await k.shot('4-accepted');
  console.log('after accept: url', k.page.url(), '| toast:', (await k.page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'), '| header:', (await k.page.locator('header').innerText()).replace(/\s+/g, ' ').slice(0, 60), '| nav items:', (await dump(k.page)).links.slice(1, 14).join(','));
  await a.close(); await k.close();
})();
