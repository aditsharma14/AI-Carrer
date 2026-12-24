const { launch, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const a = await launch({ label: 'wd2' }); await loginAs(a, 'admin');
  await a.page.goto(BASE + '/app/team'); await settle(a.page, 900);
  console.log('after fresh load:', (await a.page.locator('main').innerText()).replace(/\s+/g, ' ').match(/Pending invitations[^]*?(?=Name Email|$)/)?.[0]?.slice(0, 200) ?? 'no pending list');
  await a.close();
})();
