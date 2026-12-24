const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'seeker-j5' }); const { page } = s;
  await loginAs(s, 'seeker');
  for (const r of ['/app/settings/account', '/app/settings/profile', '/app/resumes']) {
    await page.goto(BASE + r); await settle(page, 900); await s.shot(r.replace(/\//g, '_'));
    const d = await dump(page);
    console.log('==', r, '\n  main:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 700), '\n  buttons:', JSON.stringify(d.buttons.slice(4)), '\n  fields:', JSON.stringify(d.fields));
  }
  await page.getByText('resume.pdf').first().click(); await settle(page, 1200); await s.shot('resume-detail');
  const d = await dump(page);
  console.log('== resume detail', page.url(), '\n  main:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 900), '\n  buttons:', JSON.stringify(d.buttons.slice(4)), '\n  links:', JSON.stringify(d.links.slice(12)));
  await s.close();
})();
