const { launch, BASE } = require('./lib'); const { loginAs, settle, P } = require('./ui');
(async () => {
  const h = await launch({ label: 'rm2-hugo' }); const a = await launch({ label: 'rm2-admin' }); await loginAs(h, 'hiring_manager'); await loginAs(a, 'admin');
  await h.page.goto(BASE + '/app/jobs/new'); await settle(h.page, 700); await h.page.getByLabel('Job title').fill('Hugo typed this'); await h.page.getByLabel('Description').fill('Description written by Hugo just before he was removed from the organization.'); await h.page.waitForTimeout(800);
  await a.page.goto(BASE + '/app/team'); await settle(a.page, 800); await a.page.getByRole('button', { name: 'Remove Hugo Manager' }).click(); await a.page.getByRole('button', { name: 'Remove member' }).click(); await settle(a.page, 900);
  await h.page.getByRole('button', { name: 'Publish' }).click(); await h.page.waitForTimeout(2000); await h.shot('1-after-publish');
  console.log('Hugo presses Publish after removal: url', h.page.url(), '| toast:', (await h.page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'));
  await a.page.locator('input[name=email]').fill(P.hiring_manager.email); await a.page.locator('select').first().selectOption('hiring_manager'); await a.page.getByRole('button', { name: 'Send invite' }).click(); await settle(a.page, 1200);
  await h.page.goto(BASE + '/app/invitations'); await settle(h.page, 1200); await h.page.getByRole('button', { name: /^Accept invitation/ }).first().click(); await settle(h.page, 1500);
  await h.page.goto(BASE + '/app/jobs/new'); await settle(h.page, 900); await h.shot('2-restored');
  console.log('after being invited back, the form: title="' + await h.page.getByLabel('Job title').inputValue() + '" | banner:', /Restored/.test(await h.page.locator('main').innerText()));
  await a.close(); await h.close();
})();
