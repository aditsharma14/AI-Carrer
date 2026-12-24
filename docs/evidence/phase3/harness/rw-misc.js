const { launch, dump, BASE, PASSWORD, tag } = require('./lib'); const { loginAs, settle } = require('./ui');
const T = (p, n = 400) => p.locator('main').innerText().then((t) => t.replace(/\s+/g, ' ').slice(0, n));
(async () => {
  // P2-19: anonymous loads
  for (const r of ['/', '/login', '/signup']) { const s = await launch({ label: 'anon' }); await s.page.goto(BASE + r); await settle(s.page, 800); console.log('P2-19 anonymous', r, 'console/http:', s.log.join(' ; ') || 'none'); await s.close(); }
  // P2-17: login error is in the page
  let s = await launch({ label: 'p217' }); await s.page.goto(BASE + '/login'); await s.page.getByLabel('Email').fill('nobody@p2.example.com'); await s.page.getByLabel('Password').fill('Wrong-Password-1'); await s.page.getByRole('button', { name: /log in/i }).click(); await s.page.waitForTimeout(1500); await s.shot('1-login-error');
  console.log('P2-17 login error alert:', JSON.stringify(await s.page.locator('form [role=alert]').allInnerTexts())); await s.close();
  // P2-08 + P2-13: a new seeker, no workspace name
  const email = `neo-${tag()}@p2.example.com`; s = await launch({ label: 'p208' }); const { page } = s;
  await page.goto(BASE + '/signup'); await page.getByLabel('Full name').fill('Neo Seeker'); await page.getByLabel('Email').fill(email); await page.getByLabel('Password').fill(PASSWORD); await s.shot('1-signup');
  await page.getByRole('button', { name: 'Create account' }).click(); await page.waitForURL(/\/app/); await settle(page, 600);
  console.log('P2-13 seeker signed up with no workspace name; header:', (await page.locator('header').innerText()).replace(/\s+/g, ' ').slice(0, 60));
  await page.goto(BASE + '/app/job-matching'); await settle(page, 1200); await s.shot('2-job-matching');
  console.log('P2-08 job matching without a resume:', await T(page, 300), '| links:', JSON.stringify((await dump(page)).links.filter((l) => /resume/i.test(l)))); await s.close();
  // admin: P2-01, P2-18
  s = await launch({ label: 'rw-admin' }); await loginAs(s, 'admin'); await s.page.goto(BASE + '/app/jobs'); await settle(s.page, 1000); await s.shot('1-jobs');
  console.log('P2-01 jobs list:', await T(s.page, 220)); await s.page.locator('select').first().selectOption('open'); await settle(s.page, 800); console.log('   open filter:', await T(s.page, 160));
  await s.page.goto(BASE + '/app/audit-log'); await settle(s.page, 1000); await s.shot('2-audit');
  console.log('P2-18 audit log:', await T(s.page, 700)); console.log('   raw JSON/enum in page?', /\{"|hiring_manager|http\.post|org_admin/.test(await s.page.locator('main').innerText()));
  console.log('errors:', s.log.filter((l) => !/jobs\/matches/.test(l)).join(' ; ') || 'none'); await s.close();
})();
