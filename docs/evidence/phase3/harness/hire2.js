const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'admin-cand' }); const { page } = s;
  await loginAs(s, 'admin');
  await page.goto(BASE + '/app/candidates'); await settle(page, 1000); await s.shot('1-candidates');
  console.log('cand:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 300));
  await page.locator('select, [role=combobox]').first().selectOption({ label: 'Backend Engineer (Node.js)' }).catch((e) => console.log('select err', e.message.slice(0, 100)));
  await settle(page, 1800); await s.shot('2-candidates-job');
  console.log('after job:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 500));
  console.log(JSON.stringify((await dump(page)).buttons.slice(4)), JSON.stringify((await dump(page)).fields));
  await page.getByText('Sam Seeker').first().click().catch(() => {}); await settle(page, 1500); await s.shot('3-candidate-detail');
  console.log('detail:', page.url(), (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 800));
  console.log(JSON.stringify((await dump(page)).buttons.slice(4)), JSON.stringify((await dump(page)).fields));
  console.log(s.log.filter((l) => !/refresh|demo|401|404/.test(l)).join('\n'));
  await s.close();
})();
