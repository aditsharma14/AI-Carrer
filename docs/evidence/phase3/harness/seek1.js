const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'seeker-j' }); const { page } = s;
  await loginAs(s, 'seeker');
  for (const r of ['/app/resumes', '/app/job-matching', '/app/applications', '/app/resumes/new']) {
    await page.goto(BASE + r); await settle(page, 900); await s.shot(r.replace(/\//g, '_'));
    console.log('==', r, (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 350));
    console.log('   ', JSON.stringify((await dump(page)).buttons.slice(4)), JSON.stringify((await dump(page)).fields));
  }
  console.log(s.log.filter((l) => !/refresh|demo/.test(l)).join('\n'));
  await s.close();
})();
