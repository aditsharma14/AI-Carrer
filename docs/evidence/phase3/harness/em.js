const { launch, dump, BASE } = require('./lib'); const { loginAs, settle } = require('./ui');
(async () => { const s = await launch({ label: 'p215' }); const { page } = s; await loginAs(s, 'admin');
 await page.goto(BASE + '/app/settings/profile'); await settle(page, 800); console.log('fields:', JSON.stringify((await dump(page)).fields)); console.log((await page.locator('main').innerText()).replace(/\s+/g,' ').slice(0,600)); await s.shot('1-profile');
 await page.goto(BASE + '/app/settings/account'); await settle(page, 800); console.log('account:', (await page.locator('main').innerText()).replace(/\s+/g,' ').slice(0,700)); await s.shot('2-account'); await s.close(); })();
