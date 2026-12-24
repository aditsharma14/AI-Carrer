const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
const JOB = '6b2d70f303528f8633909707';
(async () => {
  const a = await launch({ label: 'conf2-admin' });
  const r = await launch({ label: 'conf2-recruiter' });
  await loginAs(a, 'admin'); await loginAs(r, 'recruiter');
  await a.page.goto(BASE + `/app/jobs/${JOB}/edit`); await settle(a.page, 800);
  await r.page.goto(BASE + `/app/jobs/${JOB}/edit`); await settle(r.page, 800);
  await a.page.getByLabel('Description').fill('Admin version: senior backend role, on-call included.'); // admin is dirty first
  await r.page.getByLabel('Description').fill('Recruiter version: payments team, EU time zones.');
  await r.page.getByLabel('Location').fill('Berlin');
  await r.page.getByRole('button', { name: 'Save changes' }).click(); await settle(r.page, 1000);
  console.log('recruiter saved:', (await r.page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'));
  await a.page.waitForTimeout(1500);
  await a.page.getByRole('button', { name: 'Save changes' }).click(); await settle(a.page, 1200);
  await a.shot('1-conflict-panel');
  console.log('admin main:', (await a.page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 1100));
  console.log('radios:', await a.page.getByRole('radio').evaluateAll((els) => els.map((e) => (e.closest('label')?.innerText || e.value).replace(/\s+/g, ' ').slice(0, 70))));
  console.log('buttons:', JSON.stringify((await dump(a.page)).buttons.slice(4)));
  console.log('active element after 409:', await a.page.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName} ${(e.getAttribute('aria-label') || e.innerText || e.id).slice(0, 50)}` : null; }));
  console.log('live regions:', await a.page.locator('[role=alert],[aria-live]').allInnerTexts());
  await a.close(); await r.close();
})();
