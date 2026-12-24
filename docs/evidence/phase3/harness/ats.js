const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'ats' }); const { page } = s;
  page.on('response', async (r) => { if (/api\/v1\/(ai-jobs|resumes\/[0-9a-f]+\/(ats|review))/.test(r.url())) console.log(r.status(), r.request().method(), r.url().replace(BASE, '').slice(0, 80), (await r.text().catch(() => '')).slice(0, 150)); });
  await loginAs(s, 'seeker');
  await page.goto(BASE + '/app/resumes'); await settle(page, 800); await page.getByText('resume.pdf').first().click(); await settle(page, 900);
  await page.getByRole('button', { name: 'ATS Score' }).click(); await page.getByRole('button', { name: 'Calculate ATS score' }).click();
  for (const t of [2, 6, 12, 20]) { await page.waitForTimeout(t === 2 ? 2000 : t === 6 ? 4000 : t === 12 ? 6000 : 8000); console.log(`t+${t}s:`, (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(60, 330)); }
  await s.shot('1-ats-20s');
  await s.close();
})();
