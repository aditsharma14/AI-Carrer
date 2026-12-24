const { launch, dump, BASE } = require('./lib'); const { loginAs, settle } = require('./ui');
(async () => { const s = await launch({ label: 's5' }); const { page } = s; await loginAs(s, 'admin');
 await page.goto(BASE + '/app/jobs'); await page.locator('select').first().selectOption('draft'); await settle(page, 900); console.log('draft jobs:', (await page.locator('main tbody tr').allInnerTexts()).map((t) => t.split('\t')[0]).join(' | '));
 for (const r of ['/app/candidate-search', '/app/screening']) { await page.goto(BASE + r); await settle(page, 900); const opts = await page.locator('select option').allInnerTexts(); console.log(r, 'job picker options:', JSON.stringify(opts.slice(0, 12))); await s.shot(r.replace(/\//g, '_')); }
 await s.close(); })();
