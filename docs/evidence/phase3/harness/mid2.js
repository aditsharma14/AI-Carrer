const { launch, dump, BASE } = require('./lib'); const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'mid2' }); const { page } = s; let dialogs = []; page.on('dialog', async (d) => { dialogs.push(d.type()); await d.dismiss().catch(() => {}); });
  await loginAs(s, 'admin'); await page.goto(BASE + '/app/jobs/new'); await settle(page, 700);
  await page.getByLabel('Job title').fill('Draft mid-form title'); await page.getByLabel('Description').fill('Half-written description that took a while to write.');
  await page.getByRole('link', { name: 'Dashboard' }).first().click(); await settle(page, 600); await s.shot('1-leave-dialog');
  console.log('P2-11 sidebar link with unsaved text: url', page.url(), '| dialog:', (await page.getByRole('dialog').innerText()).replace(/\s+/g, ' '));
  await page.getByRole('button', { name: 'Keep editing' }).click(); await page.waitForTimeout(300); console.log('  keep editing -> still on', page.url(), 'title="' + await page.getByLabel('Job title').inputValue() + '"');
  await page.getByRole('link', { name: 'Dashboard' }).first().click(); await page.getByRole('button', { name: 'Leave without saving' }).click(); await settle(page, 800);
  console.log('  leave -> url', page.url());
  await page.goBack(); await settle(page, 900); await s.shot('2-back-restored');
  console.log('P2-06 Back to the form: title="' + await page.getByLabel('Job title').inputValue() + '" | banner:', (await page.locator('main').innerText()).match(/Restored[^.]*\./)?.[0]);
  await page.getByLabel('Job title').fill('Double click job ' + Date.now()); await page.getByLabel('Description').fill('Double click description with enough words to pass validation easily.');
  const reqs = []; page.on('request', (r) => { if (r.method() === 'POST' && /\/jobs$/.test(r.url())) reqs.push(1); });
  await page.getByRole('button', { name: 'Publish' }).dblclick(); await settle(page, 1500); console.log('POST /jobs after double click:', reqs.length, '| url', page.url());
  await page.goto(BASE + '/app/jobs/new'); await settle(page, 700); console.log('after publishing, a new form is empty again: title="' + await page.getByLabel('Job title').inputValue() + '"');
  // sign-out clears drafts (P2-06): type, log out, log in as someone else on the same browser
  await page.getByLabel('Job title').fill('Secret draft'); await page.getByRole('button', { name: 'Account menu' }).click(); await page.getByRole('menuitem', { name: /log out/i }).click(); await settle(page, 800);
  if (await page.getByRole('dialog').count()) await page.getByRole('button', { name: 'Leave without saving' }).click().catch(() => {});
  await settle(page, 600); console.log('after logout url', page.url(), '| localStorage drafts left:', await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('draft:')).length));
  await s.close();
})();
