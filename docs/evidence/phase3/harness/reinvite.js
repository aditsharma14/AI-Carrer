const { launch, BASE } = require('./lib'); const { loginAs, settle, P } = require('./ui');
(async () => {
  const a = await launch({ label: 're-admin' }); await loginAs(a, 'admin'); await a.page.goto(BASE + '/app/team'); await settle(a.page, 700);
  await a.page.locator('input[name=email]').fill(P.hiring_manager.email); await a.page.locator('select').first().selectOption('hiring_manager'); await a.page.getByRole('button', { name: 'Send invite' }).click(); await settle(a.page, 1200);
  const h = await launch({ label: 're-hugo' }); await loginAs(h, 'hiring_manager', { switchOrg: false }); await h.page.goto(BASE + '/app/invitations'); await settle(h.page, 1200);
  await h.page.getByRole('button', { name: /^Accept invitation/ }).first().click(); await settle(h.page, 1500);
  console.log('Hugo re-invited and accepted:', (await h.page.locator('header').innerText()).replace(/\s+/g, ' ').slice(0, 50), '| toast', (await h.page.locator('[role=status]').allInnerTexts()).join('|'));
  await h.page.goto(BASE + '/app/jobs/new'); await settle(h.page, 900);
  console.log('Hugo form after earlier removal: title="' + await h.page.getByLabel('Job title').inputValue() + '" banner:', /Restored/.test(await h.page.locator('main').innerText())); await h.shot('1-draft-after-removal');
  await a.close(); await h.close();
})();
