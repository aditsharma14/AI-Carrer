const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'long', width: 360, height: 740 }); const { page } = s;
  await loginAs(s, 'admin');
  await page.goto(BASE + '/app/jobs/new'); await settle(page, 700);
  const title = 'Senior' + 'Superlongunbrokenwordforatitle'.repeat(8) + ' Engineer';
  await page.getByLabel('Job title').fill(title);
  await page.getByLabel('Description').fill('Lorem ipsum dolor sit amet '.repeat(400));
  await page.getByRole('button', { name: 'Save as draft' }).click(); await settle(page, 1500); await s.shot('1-after-publish-long');
  console.log('long publish: url', page.url(), '| toasts:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'), '| field errors:', (await page.locator('p.text-rose-600,[class*=error],[role=alert]').allInnerTexts()).join('|').slice(0, 200));
  console.log(' overflowX:', (await dump(page)).overflowX);
  if (/jobs\/[0-9a-f]{24}$/.test(page.url())) {
    console.log(' detail overflowX:', (await dump(page)).overflowX);
    await page.goto(BASE + '/app/jobs'); await page.locator('select').first().selectOption('open'); await settle(page, 900); await s.shot('2-list-long');
    console.log(' list overflowX:', (await dump(page)).overflowX);
  }
  // 5000-char title
  await page.goto(BASE + '/app/jobs/new'); await settle(page, 600);
  await page.getByLabel('Job title').fill('T'.repeat(5000)); await page.getByLabel('Description').fill('Short but valid description text for a job posting here.');
  await page.getByRole('button', { name: 'Save as draft' }).click(); await settle(page, 1500); await s.shot('3-title-5000');
  console.log('5000-char title: url', page.url(), '| text near field:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').match(/(too long|at most|characters|must be)[^.]*/i)?.[0] || 'NO MESSAGE', '| toasts:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'));
  // profile long name
  await page.goto(BASE + '/app/settings/profile'); await settle(page, 700);
  await page.getByLabel('Name', { exact: true }).fill('N'.repeat(300)); await page.getByRole('button', { name: 'Save changes' }).click(); await settle(page, 1200);
  console.log('300-char name: toasts:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'), '| inline:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').match(/(too long|at most|characters)[^.]*/i)?.[0] || 'none');
  console.log(s.log.filter((l) => !/refresh|demo|401|404/.test(l)).join('\n').slice(0, 500));
  await s.close();
})();
