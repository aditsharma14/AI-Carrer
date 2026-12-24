const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
const fill = async (page, t) => { await page.getByLabel('Job title').fill(t); await page.getByLabel('Description').fill('A description that is long enough to be valid for the job form, with several words.'); };
const toasts = (p) => p.locator('[role=status],[role=alert]').allInnerTexts().then((t) => t.join('|'));
(async () => {
  // ---- (a) session expires while the form is open
  let s = await launch({ label: 'exp' }); let page = s.page;
  await loginAs(s, 'admin'); await page.goto(BASE + '/app/jobs/new'); await settle(page, 600);
  await fill(page, 'Expired session job');
  await page.route('**/api/v1/auth/refresh', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"code":"UNAUTHORIZED","message":"Invalid or expired refresh token"}' }));
  await page.route('**/api/v1/jobs', (r) => r.request().method() === 'POST' ? r.fulfill({ status: 401, contentType: 'application/json', body: '{"code":"UNAUTHORIZED","message":"Token expired"}' }) : r.continue());
  await page.getByRole('button', { name: 'Publish' }).click(); await settle(page, 1500); await s.shot('1-expired');
  console.log('(a) expired: url=', page.url(), '| toast:', await toasts(page), '| body:', (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 200));
  await s.close();
  // ---- (b) slow API: 6 s on POST /jobs
  s = await launch({ label: 'slow' }); page = s.page;
  await loginAs(s, 'admin'); await page.goto(BASE + '/app/jobs/new'); await settle(page, 600); await fill(page, 'Slow API job ' + Date.now());
  let posts = 0;
  await page.route('**/api/v1/jobs', async (r) => { if (r.request().method() === 'POST') { posts++; await new Promise((x) => setTimeout(x, 6000)); } r.continue(); });
  await page.getByRole('button', { name: 'Publish' }).click(); await page.waitForTimeout(1200); await s.shot('2-slow-in-flight');
  const btn = await page.getByRole('button', { name: /Publish|Publishing|Saving/ }).first();
  console.log('(b) slow: in-flight buttons:', JSON.stringify((await dump(page)).buttons.slice(4)), '| publish disabled?', await btn.isDisabled().catch(() => 'n/a'), '| aria-busy:', await btn.getAttribute('aria-busy').catch(() => null));
  await page.waitForTimeout(6500); await settle(page, 800);
  console.log('    after completion url=', page.url(), 'posts=', posts);
  // navigate away during slow request
  await s.close();
  // ---- (c) failing API: 500 on POST /jobs, then 503
  s = await launch({ label: 'fail' }); page = s.page;
  await loginAs(s, 'admin'); await page.goto(BASE + '/app/jobs/new'); await settle(page, 600); await fill(page, 'Failing API job');
  await page.route('**/api/v1/jobs', (r) => r.request().method() === 'POST' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"INTERNAL","message":"Internal error"}' }) : r.continue());
  await page.getByRole('button', { name: 'Publish' }).click(); await settle(page, 1200); await s.shot('3-500');
  console.log('(c) 500: toast:', await toasts(page), '| title kept:', await page.getByLabel('Job title').inputValue(), '| desc kept:', (await page.getByLabel('Description').inputValue()).length > 10);
  await page.unroute('**/api/v1/jobs'); await page.route('**/api/v1/jobs', (r) => r.request().method() === 'POST' ? r.abort('connectionrefused') : r.continue());
  await page.getByRole('button', { name: 'Publish' }).click(); await settle(page, 1200);
  console.log('    network down: toast:', await toasts(page));
  // list page with failing API
  await page.route('**/api/v1/jobs?**', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"code":"UNAVAILABLE","message":"down"}' }));
  await page.goto(BASE + '/app/jobs'); await settle(page, 1500); await s.shot('4-list-503');
  console.log('    list 503:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 200));
  await s.close();
})();
