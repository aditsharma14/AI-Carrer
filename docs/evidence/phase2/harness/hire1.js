const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'admin-jobs' }); const { page } = s;
  await loginAs(s, 'admin');
  await page.goto(BASE + '/app/jobs/new'); await settle(page);
  await page.getByLabel('Job title').fill('Backend Engineer (Node.js)');
  await page.getByLabel('Location').fill('Remote');
  await page.getByLabel('Description').fill('Build and run Node.js services with MongoDB and Redis. You will own APIs, queues and on-call. We use Express, BullMQ and React.');
  await s.shot('1-form-filled');
  await page.getByRole('button', { name: 'Publish' }).click();
  await settle(page, 1200); await s.shot('2-after-publish');
  console.log('after publish:', JSON.stringify(await dump(page)).slice(0, 900));
  console.log('toasts:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'));
  // list: initial load
  await page.goto(BASE + '/app/jobs'); await settle(page, 1000); await s.shot('3-list-initial');
  console.log('list initial body:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 200));
  // workaround attempts
  await page.getByRole('combobox').first().selectOption('open').catch(async () => { await page.locator('select').first().selectOption('open'); });
  await settle(page, 1000); await s.shot('4-list-open-filter');
  console.log('list open-filter body:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 300));
  await page.locator('select').first().selectOption('');
  await settle(page, 800);
  console.log('back to all body:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 200));
  console.log(s.log.filter((l) => !/refresh/.test(l)).join('\n'));
  await s.close();
})();
