const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
const T = (p, n = 480) => p.locator('main').innerText().then((t) => t.replace(/\s+/g, ' ').slice(0, n));
(async () => {
  const s = await launch({ label: 'admin3' }); const { page } = s;
  await loginAs(s, 'admin');
  for (const r of ['/app/dashboard', '/app/analytics', '/app/audit-log', '/app/feedback', '/app/candidate-search', '/app/screening']) { await page.goto(BASE + r); await settle(page, 1200); await s.shot(r.replace(/\//g, '_')); console.log('==', r, '\n  ', await T(page)); }
  // candidate search
  await page.goto(BASE + '/app/candidate-search'); await settle(page, 700);
  console.log('  search fields:', JSON.stringify((await dump(page)).fields));
  const q = page.getByRole('textbox').first(); await q.fill('node.js express'); await page.keyboard.press('Enter'); await page.waitForTimeout(2500); await s.shot('cs-result'); console.log('  search result:', await T(page));
  // interview generator
  await page.goto(BASE + '/app/interview-generator'); await settle(page, 700);
  await page.getByPlaceholder(/Target role/).fill('Staff Backend Engineer'); await page.getByRole('button', { name: /generate/i }).first().click(); await page.waitForTimeout(5000); await s.shot('ig-result'); console.log('== interview generator:', await T(page, 600));
  // command palette
  await page.goto(BASE + '/app/dashboard'); await settle(page, 600); await page.keyboard.press('Control+k'); await page.waitForTimeout(500); await s.shot('palette');
  console.log('palette open:', await page.getByRole('dialog').count(), (await page.getByRole('dialog').allInnerTexts()).join('|').replace(/\s+/g, ' ').slice(0, 300));
  console.log(s.log.filter((l) => !/refresh|demo|401|404/.test(l)).join('\n').slice(0, 600));
  await s.close();
})();
