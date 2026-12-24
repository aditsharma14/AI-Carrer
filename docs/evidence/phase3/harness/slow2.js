const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'slow2' }); const { page } = s; await loginAs(s, 'admin');
  // slow list
  await page.route('**/api/v1/jobs?**', async (r) => { await new Promise((x) => setTimeout(x, 5000)); r.continue(); });
  await page.goto(BASE + '/app/jobs'); await page.locator('select').first().selectOption('open'); await page.waitForTimeout(1200); await s.shot('1-slow-list');
  console.log('slow list at +1.2s:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 200), '| skeleton/spinner present:', await page.locator('[class*=animate-pulse],[class*=animate-spin],[role=progressbar],[aria-busy=true]').count());
  await page.unroute('**/api/v1/jobs?**');
  // double click Send invite, count POSTs
  await page.goto(BASE + '/app/team'); await settle(page, 700);
  let n = 0; page.on('request', (r) => { if (r.method() === 'POST' && /organizations\/invites$/.test(r.url())) n++; });
  await page.locator('input[name=email]').fill('dbl-' + Date.now() + '@p2.example.com'); await page.getByRole('button', { name: 'Send invite' }).dblclick(); await settle(page, 1500);
  console.log('Send invite double click -> POSTs:', n, '| toasts:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'), '| email field after:', JSON.stringify(await page.locator('input[name=email]').inputValue()));
  // invite validation: bad address
  await page.locator('input[name=email]').fill('not-an-email'); await page.getByRole('button', { name: 'Send invite' }).click(); await page.waitForTimeout(1000);
  console.log('invalid address ->', JSON.stringify((await page.locator('main').innerText()).replace(/\s+/g, ' ').match(/(valid|invalid|email)[^.]{0,60}/gi)), '| toasts:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'));
  // own role select: admin demoting self?
  const own = page.getByRole('combobox', { name: /Role of Ada/ });
  console.log('own row role control enabled?', await own.isEnabled(), '| remove own button:', await page.getByRole('button', { name: /Remove Ada/ }).count());
  await s.close();
})();
