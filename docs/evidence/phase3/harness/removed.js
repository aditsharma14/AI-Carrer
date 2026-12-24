const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
const JOB = '6b2d70f303528f8633909707';
(async () => {
  const h = await launch({ label: 'removed-hm' }); const a = await launch({ label: 'removed-admin' });
  await loginAs(h, 'hiring_manager'); await loginAs(a, 'admin');
  await h.page.goto(BASE + `/app/jobs/${JOB}`); await settle(h.page, 800);
  await h.page.goto(BASE + '/app/jobs/new'); await settle(h.page, 600);
  await h.page.getByLabel('Job title').fill('Hugo mid-form job'); await h.page.getByLabel('Description').fill('Description written by Hugo just before he was removed from the organization.');
  await a.page.goto(BASE + '/app/team'); await settle(a.page, 800);
  await a.page.getByRole('button', { name: 'Remove Hugo Manager' }).click(); await a.page.waitForTimeout(400);
  console.log('remove dialog:', (await a.page.getByRole('dialog').innerText()).replace(/\s+/g, ' '));
  await a.page.getByRole('button', { name: 'Remove member' }).click(); await settle(a.page, 1000);
  console.log('admin toast:', (await a.page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'));
  // Hugo, page still open, publishes
  await h.page.getByRole('button', { name: 'Publish' }).click(); await h.page.waitForTimeout(2500); await h.shot('1-after-publish');
  console.log('HM publish after removal: url', h.page.url(), '| text:', (await h.page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 300), '| toasts:', (await h.page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'));
  console.log('HM log:', h.log.filter((l) => !/refresh|demo/.test(l)).join(' ; ').slice(0, 400));
  // then navigates
  await h.page.getByRole('link', { name: 'Candidates' }).first().click().catch(() => {}); await settle(h.page, 1200); await h.shot('2-after-nav');
  console.log('HM after nav: url', h.page.url(), '|', (await h.page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200), '| header org:', (await h.page.locator('header').innerText()).replace(/\s+/g, ' ').slice(0, 60));
  await h.page.reload(); await settle(h.page, 1500); await h.shot('3-after-reload');
  console.log('HM after reload: url', h.page.url(), '|', (await h.page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 250));
  await h.close(); await a.close();
})();
