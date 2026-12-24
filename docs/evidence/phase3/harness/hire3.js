const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'admin-cand2' }); const { page } = s;
  await loginAs(s, 'admin');
  await page.goto(BASE + '/app/jobs?x=1'); await page.locator('select').first().selectOption('open'); await settle(page, 1000);
  console.log('list:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 300));
  await page.getByText('Backend Engineer (Node.js)').first().click(); await settle(page, 1000); await s.shot('1-job-detail');
  console.log('job detail:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 500));
  await page.getByRole('button', { name: 'Run candidate matching' }).click(); await settle(page, 1500); await s.shot('2-after-run');
  console.log('after run:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 500), '| toasts:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'));
  await page.waitForTimeout(6000); await page.reload(); await settle(page, 1000); await s.shot('3-job-after-run');
  console.log('job after:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 600));
  await page.getByRole('link', { name: 'View ranked candidates' }).click(); await settle(page, 1500); await s.shot('4-ranked');
  console.log('ranked:', page.url(), (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 600));
  console.log(JSON.stringify((await dump(page)).buttons.slice(4)), JSON.stringify((await dump(page)).links.slice(13)));
  console.log(s.log.filter((l) => !/refresh|demo|401|404/.test(l)).join('\n'));
  await s.close();
})();
