const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'long2', width: 360, height: 740 }); const { page } = s;
  await loginAs(s, 'admin');
  await page.goto(BASE + '/app/jobs/new'); await settle(page, 700);
  await page.getByLabel('Job title').fill('W'.repeat(115)); await page.getByLabel('Location').fill('L'.repeat(100));
  await page.getByLabel('Description').fill(('Unbrokenlongwordwithoutspaces' + 'x'.repeat(200) + ' ').repeat(3) + 'normal text '.repeat(200));
  await page.getByRole('button', { name: 'Save as draft' }).click(); await settle(page, 1500);
  console.log('created:', page.url(), 'overflowX detail:', (await dump(page)).overflowX); await s.shot('1-detail');
  await page.goto(BASE + '/app/jobs'); await page.locator('select').first().selectOption('draft'); await settle(page, 900);
  console.log('list overflowX:', (await dump(page)).overflowX); await s.shot('2-list');
  // team page long name
  await page.goto(BASE + '/app/team'); await settle(page, 800);
  console.log('team overflowX:', (await dump(page)).overflowX);
  await s.close();
})();
