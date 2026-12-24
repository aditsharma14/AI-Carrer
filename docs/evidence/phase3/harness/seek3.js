const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'seeker-j3' }); const { page } = s;
  await loginAs(s, 'seeker');
  await page.goto(BASE + '/app/job-matching'); await settle(page, 1200); await s.shot('1-matches');
  console.log('matches:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 300));
  await page.getByText('Backend Engineer (Node.js)').first().click(); await settle(page, 1000); await s.shot('2-job-detail');
  console.log('detail:', page.url(), (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 600));
  console.log(JSON.stringify((await dump(page)).buttons));
  const apply = page.getByRole('button', { name: /apply/i }).first();
  await apply.click(); await settle(page, 1500); await s.shot('3-after-apply');
  console.log('after apply:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 500));
  console.log('toasts:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'));
  // double apply
  const again = page.getByRole('button', { name: /apply|applied/i }).first();
  console.log('second button text:', await again.innerText().catch(() => 'none'), 'disabled?', await again.isDisabled().catch(() => 'n/a'));
  await page.goto(BASE + '/app/applications'); await settle(page, 1000); await s.shot('4-applications');
  console.log('applications:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 500));
  console.log(s.log.filter((l) => !/refresh|demo|401|404/.test(l)).join('\n'));
  await s.close();
})();
