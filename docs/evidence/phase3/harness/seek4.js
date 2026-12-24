const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'seeker-j4' }); const { page } = s;
  await loginAs(s, 'seeker');
  await page.goto(BASE + '/app/applications'); await settle(page, 1000); await s.shot('1-applications-hired');
  console.log('applications:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 400));
  console.log('buttons:', JSON.stringify((await dump(page)).buttons.slice(4)));
  await page.getByRole('button', { name: /Notifications/ }).click(); await page.waitForTimeout(700); await s.shot('2-notifications');
  console.log('notifications panel:', (await page.locator('[role=dialog],[role=menu],[data-radix-popper-content-wrapper]').allInnerTexts()).join('||').replace(/\s+/g, ' ').slice(0, 600));
  await s.close();
})();
