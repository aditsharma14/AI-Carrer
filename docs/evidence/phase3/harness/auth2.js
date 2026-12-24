const { launch, BASE } = require('./lib');
const { settle, P } = require('./ui');
(async () => {
  const s = await launch({ label: 'auth2' }); const { page } = s;
  await page.goto(BASE + '/login'); await settle(page, 500);
  await page.getByLabel('Email').fill(P.seeker.email); await page.getByLabel('Password').fill('wrong-password-123');
  const before = (await page.locator('body').innerText());
  await page.getByRole('button', { name: /log in/i }).click();
  for (const t of [150, 400, 1000, 2500]) { await page.waitForTimeout(t); const now = await page.locator('body').innerText(); console.log(`t+${t}:`, JSON.stringify(now.split('\n').filter((l) => l.trim() && !before.includes(l)))); }
  await s.shot('1-wrong'); await s.close();
})();
