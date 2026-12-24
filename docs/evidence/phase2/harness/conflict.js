const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
const JOB = '6b2d0abc59bc62f6e44c6877';
(async () => {
  const a = await launch({ label: 'conf-admin' });
  const r = await launch({ label: 'conf-recruiter' });
  await loginAs(a, 'admin'); await loginAs(r, 'recruiter');
  await a.page.goto(BASE + `/app/jobs/${JOB}/edit`); await settle(a.page, 800);
  await r.page.goto(BASE + `/app/jobs/${JOB}/edit`); await settle(r.page, 800);
  // recruiter saves a description change first
  await r.page.getByLabel('Description').fill('Recruiter version: we need a Node.js engineer for payments. Remote, EU time zones.');
  await r.page.getByRole('button', { name: 'Save changes' }).click(); await settle(r.page, 1000);
  console.log('recruiter saved:', (await r.page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'));
  // admin (stale) edits description and title, saves
  await a.page.getByLabel('Job title').fill('Backend Engineer (Node.js) — Senior');
  await a.page.getByLabel('Description').fill('Admin version: senior backend role, on-call included.');
  await a.page.getByRole('button', { name: 'Save changes' }).click(); await settle(a.page, 1200);
  await a.shot('1-conflict-panel');
  console.log('admin main:', (await a.page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 900));
  console.log('admin buttons:', JSON.stringify((await dump(a.page)).buttons.slice(4)));
  // keyboard: is focus moved into the conflict panel?
  console.log('active element after 409:', await a.page.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName} ${e.getAttribute('aria-label') || e.innerText?.slice(0, 40) || e.id}` : null; }));
  // choose "mine" only for description? find radios
  console.log('radios:', await a.page.getByRole('radio').evaluateAll((els) => els.map((e) => (e.closest('label')?.innerText || e.getAttribute('aria-label') || e.value).replace(/\s+/g, ' ').slice(0, 60))));
  await a.close(); await r.close();
})();
