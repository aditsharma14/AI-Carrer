const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'fail2' }); const { page } = s;
  await loginAs(s, 'admin'); await page.goto(BASE + '/app/jobs/new'); await settle(page, 600);
  await page.getByLabel('Job title').fill('Failing API job'); await page.getByLabel('Description').fill('A description that is long enough to be valid for the job form, with several words.');
  let n = 0;
  await page.route('**/api/v1/jobs', (r) => { if (r.request().method() === 'POST') { n++; return r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL', message: 'Internal error', requestId: 'r-1' }) }); } return r.continue(); });
  const before = await page.locator('body').innerText();
  await page.getByRole('button', { name: 'Publish' }).click();
  for (const t of [300, 1000, 2500]) { await page.waitForTimeout(t); const now = await page.locator('body').innerText(); console.log(`t+${t}: new text:`, JSON.stringify(now.split('\n').filter((l) => l.trim() && !before.includes(l)).slice(0, 5)), '| POSTs:', n); }
  console.log('alerts:', await page.locator('[role=alert],[role=status],[aria-live]').count(), '| toast containers:', await page.locator('[class*=toast],[data-sonner-toaster],[id*=toast]').count());
  await s.close();
})();
