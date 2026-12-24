const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
const toasts = (page) => page.locator('[role=status],[role=alert]').allInnerTexts().then((t) => t.join('|'));
(async () => {
  const s = await launch({ label: 'clear' }); const { page } = s;
  await loginAs(s, 'admin');
  // ---- job: clear the location
  await page.goto(BASE + '/app/jobs/6b2d70f303528f8633909707/edit'); await settle(page, 1000);
  console.log('job edit before:', await page.getByLabel('Location').inputValue(), '|', (await dump(page)).buttons.filter((b) => /save|publish|update/i.test(b)));
  await page.getByLabel('Location').fill('');
  const save = page.getByRole('button', { name: /^(Save|Update|Save changes|Publish)/ }).first();
  await save.click(); await settle(page, 1200);
  console.log(' job: toast:', await toasts(page), '| url:', page.url());
  await page.goto(BASE + '/app/jobs/6b2d70f303528f8633909707/edit'); await settle(page, 800);
  console.log(' job location after clearing+save+reload: "' + (await page.getByLabel('Location').inputValue()) + '"');
  await s.shot('1-job-clear-location');
  // ---- org settings: rename
  await page.goto(BASE + '/app/settings/organization'); await settle(page, 800);
  const orgName = await page.getByLabel('Organization name').inputValue();
  await page.getByLabel('Organization name').fill(orgName + ' Ltd');
  await page.getByRole('button', { name: 'Save changes' }).click(); await settle(page, 1000);
  console.log('org rename toast:', await toasts(page));
  await page.reload(); await settle(page, 800);
  console.log(' org name after reload:', await page.getByLabel('Organization name').inputValue(), '| header shows:', (await page.locator('header').innerText()).replace(/\s+/g, ' ').slice(0, 60));
  // ---- profile: change email and name
  await page.goto(BASE + '/app/settings/profile'); await settle(page, 800);
  await page.getByLabel('Name').fill('Ada Admin-Lovelace');
  await page.getByLabel('Email').fill('changed-' + Date.now() + '@p2.example.com');
  await page.getByRole('button', { name: 'Save changes' }).click(); await settle(page, 1000);
  console.log('profile save toast:', await toasts(page));
  await page.reload(); await settle(page, 800);
  console.log(' after reload name="' + (await page.getByLabel('Name').inputValue()) + '" email="' + (await page.getByLabel('Email').inputValue()) + '"');
  await s.shot('2-profile');
  console.log(s.log.filter((l) => !/refresh|demo|401|404/.test(l)).join('\n'));
  await s.close();
})();
