const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'reopen' }); const { page } = s; await loginAs(s, 'admin');
  await page.goto(BASE + '/app/jobs'); await page.locator('select').first().selectOption('open'); await settle(page, 900);
  await page.getByText('Data Analyst').first().click(); await settle(page, 800);
  await page.getByRole('button', { name: 'Close job' }).click(); await page.getByRole('dialog').getByRole('button').last().click(); await settle(page, 1200);
  console.log('closed job page buttons:', JSON.stringify((await dump(page)).buttons.slice(4)), '| links:', JSON.stringify((await dump(page)).links.slice(13)), '| text:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 160));
  await s.shot('1-closed'); await s.close();
})();
