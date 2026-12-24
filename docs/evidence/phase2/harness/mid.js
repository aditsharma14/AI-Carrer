const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'mid' }); const { page } = s;
  let dialogs = []; page.on('dialog', async (d) => { dialogs.push(d.type() + ':' + d.message().slice(0, 60)); await d.dismiss().catch(() => {}); });
  await loginAs(s, 'admin');
  await page.goto(BASE + '/app/jobs/new'); await settle(page, 700);
  await page.getByLabel('Job title').fill('Draft mid-form title'); await page.getByLabel('Description').fill('Half-written description that took a while to write.');
  // 1. reload
  await page.reload({ waitUntil: 'load' }).catch(() => {}); await settle(page, 800);
  console.log('after reload: title="' + await page.getByLabel('Job title').inputValue() + '" desc="' + (await page.getByLabel('Description').inputValue()).slice(0, 30) + '" dialogs=' + JSON.stringify(dialogs));
  // 2. in-app navigation away (sidebar) with dirty form
  await page.getByLabel('Job title').fill('Draft mid-form title 2'); await page.getByLabel('Description').fill('Second half-written description.');
  await page.getByRole('link', { name: 'Dashboard' }).first().click(); await settle(page, 700);
  console.log('after clicking Dashboard link: url=', page.url(), '| dialogs=', JSON.stringify(dialogs), '| confirm shown?', await page.getByRole('dialog').count());
  // 3. browser back to the form
  await page.goBack(); await settle(page, 700);
  console.log('after back: url=', page.url(), 'title="' + await page.getByLabel('Job title').inputValue().catch(() => 'n/a') + '"');
  // 4. double click Publish
  await page.getByLabel('Job title').fill('Double click job ' + Date.now()); await page.getByLabel('Description').fill('Double click description with enough words to pass validation easily.');
  const reqs = []; page.on('request', (r) => { if (r.method() === 'POST' && /\/jobs$/.test(r.url())) reqs.push(r.url()); });
  await page.getByRole('button', { name: 'Publish' }).dblclick(); await settle(page, 1500);
  console.log('POST /jobs count after dblclick Publish:', reqs.length, '| url:', page.url());
  await page.goto(BASE + '/app/jobs'); await page.locator('select').first().selectOption('open'); await settle(page, 900);
  console.log('jobs with that title:', (await page.locator('main').innerText()).match(/Double click job/g)?.length);
  await s.close();
})();
