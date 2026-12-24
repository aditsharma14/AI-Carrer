const { launch, dump, BASE, PASSWORD } = require('./lib');
const { settle, P } = require('./ui');
const body = (p) => p.locator('form').first().innerText().then((t) => t.replace(/\s+/g, ' ').slice(0, 250));
(async () => {
  const s = await launch({ label: 'auth' }); const { page } = s;
  // wrong password / unknown user: same message?
  await page.goto(BASE + '/login'); await settle(page, 500);
  await page.getByLabel('Email').fill(P.seeker.email); await page.getByLabel('Password').fill('wrong-password-123'); await page.getByRole('button', { name: /log in/i }).click(); await page.waitForTimeout(1200);
  console.log('wrong password:', await body(page), '| alert:', (await page.locator('[role=alert]').allInnerTexts()).join('|'));
  // protected page while logged out -> login -> returns?
  await page.goto(BASE + '/app/team'); await settle(page, 800); console.log('logged-out /app/team ->', page.url(), '|', (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 80));
  await page.getByLabel('Email').fill(P.admin.email); await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: /log in/i }).click(); await page.waitForURL(/\/app/); await settle(page, 600);
  console.log('after login lands on:', page.url());
  // org switch persistence on reload for an invited member
  await page.close();
  const p2 = await s.context.newPage(); await p2.goto(BASE + '/app/dashboard'); await settle(p2, 800);
  console.log('session persists in new tab:', p2.url());
  // signup duplicate email + weak password + mismatched
  await s.context.clearCookies(); await p2.goto(BASE + '/signup'); await settle(p2, 500);
  await p2.getByLabel('Full name').fill('Dup User'); await p2.getByLabel('Email').fill(P.seeker.email); await p2.getByLabel(/workspace|company/i).fill('Dup space'); await p2.getByLabel('Password').fill('short'); await p2.getByRole('button', { name: 'Create account' }).click(); await p2.waitForTimeout(800);
  console.log('weak password:', await body(p2));
  await p2.getByLabel('Password').fill(PASSWORD); await p2.getByRole('button', { name: 'Create account' }).click(); await p2.waitForTimeout(1500);
  console.log('duplicate email:', await body(p2), '| alerts:', (await p2.locator('[role=alert],[role=status]').allInnerTexts()).join('|'));
  // forgot password
  await p2.goto(BASE + '/forgot-password'); await settle(p2, 500); await p2.getByLabel('Email').fill('nobody-here@p2.example.com'); await p2.getByRole('button').first().click(); await p2.waitForTimeout(1200);
  console.log('forgot (unknown address):', (await p2.locator('main, form, body').first().innerText()).replace(/\s+/g, ' ').slice(0, 200));
  await s.close();
})();
