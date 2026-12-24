const { launch, dump, BASE } = require('./lib'); const { loginAs, settle } = require('./ui');
const JOB = '6b2d70f303528f8633909707'; const T = (p, n = 400) => p.locator('main').innerText().then((t) => t.replace(/\s+/g, ' ').slice(0, n));
(async () => {
  for (const who of ['recruiter', 'hiring_manager']) {
    const s = await launch({ label: 'rw-' + who }); const { page } = s; await loginAs(s, who);
    await page.goto(BASE + '/app/jobs/' + JOB); await settle(page, 900); await s.shot('1-admin-job');
    console.log(who, 'on the administrator job: buttons', JSON.stringify((await dump(page)).buttons.slice(5)), 'links', JSON.stringify((await dump(page)).links.filter((l) => /Edit|ranked|interview/i.test(l))));
    await page.goto(BASE + '/app/candidates?jobId=' + JOB); await settle(page, 1200); await s.shot('2-candidates');
    console.log(who, 'candidates: move control?', await page.getByText('Move to stage').count(), '|', await T(page, 260));
    await page.goto(BASE + '/app/settings/organization'); await settle(page, 800); await s.shot('3-org-settings');
    console.log(who, 'org settings:', await T(page, 260), '| readonly inputs:', await page.locator('input[readonly]').count(), '| save button:', await page.getByRole('button', { name: 'Save changes' }).count());
    await page.goto(BASE + '/app/team'); await settle(page, 800); await s.shot('4-team');
    console.log(who, 'team: invite form?', await page.getByRole('button', { name: 'Send invite' }).count(), '| role selects:', await page.getByRole('combobox', { name: /^Role of/ }).count(), '| remove buttons:', await page.getByRole('button', { name: /^Remove / }).count());
    await page.goto(BASE + '/app/jobs/new'); await settle(page, 600);
    if (who === 'recruiter') {
      await page.getByLabel('Job title').fill('Rae own job'); await page.getByLabel('Description').fill('A description that is long enough to be valid for the job form, with several words.');
      await page.getByRole('button', { name: 'Publish' }).click(); await settle(page, 1500);
      console.log('recruiter own job: buttons', JSON.stringify((await dump(page)).buttons.slice(5)), JSON.stringify((await dump(page)).links.filter((l) => /Edit/i.test(l))));
      await s.shot('5-own-job');
    }
    console.log(who, 'errors:', s.log.filter((l) => !/jobs\/matches|resumes/.test(l)).join(' ; ') || 'none');
    await s.close();
  }
  const i = await launch({ label: 'rw-interviewer' }); await loginAs(i, 'interviewer');
  await i.page.goto(BASE + '/app/dashboard'); await settle(i.page, 800); await i.shot('1-dashboard');
  console.log('interviewer dashboard:', await T(i.page, 400), '| nav:', (await dump(i.page)).links.slice(1, 12).join(','));
  console.log('interviewer errors:', i.log.filter((l) => !/jobs\/matches|resumes/.test(l)).join(' ; ') || 'none');
  await i.close();
})();
