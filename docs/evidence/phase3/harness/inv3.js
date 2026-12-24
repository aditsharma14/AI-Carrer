const { launch, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'inv3' }); const { page } = s; await loginAs(s, 'admin');
  await page.goto(BASE + '/app/team'); await settle(page, 700);
  await page.locator('input[name=email]').fill('not-an-email'); 
  const before = (await page.locator('body').innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
  await page.getByRole('button', { name: 'Send invite' }).click(); await page.waitForTimeout(1200);
  const after = (await page.locator('body').innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
  console.log('invalid address ->', JSON.stringify(after.filter((l) => !before.includes(l))), '| field kept:', await page.locator('input[name=email]').inputValue(), '| aria-invalid:', await page.locator('input[name=email]').getAttribute('aria-invalid'));
  // pending invitations list: cancel
  console.log('pending list:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').match(/Pending invitations[^]*?(?=Name Email|$)/)?.[0]?.slice(0, 250));
  await s.close();
})();
