const { launch, dump, BASE } = require('./lib'); const { loginAs, settle } = require('./ui');
(async () => {
  const a = await launch({ label: 's2-admin' }); await loginAs(a, 'admin'); await a.page.goto(BASE + '/app/team'); await settle(a.page, 700);
  const sel = a.page.getByRole('combobox', { name: 'Role of Rae Recruiter' }); await sel.selectOption('org_admin'); await a.page.getByRole('button', { name: /^Change role of Rae/ }).click(); await a.page.getByRole('dialog').getByRole('button', { name: 'Change role' }).click(); await settle(a.page, 900);
  const r = await launch({ label: 's2-rae' }); await loginAs(r, 'recruiter'); await r.page.goto(BASE + '/app/settings/organization'); await settle(r.page, 800);
  console.log('S-2 Rae (administrator) on org settings: save button', await r.page.getByRole('button', { name: 'Save changes' }).count());
  await sel.selectOption('recruiter'); await a.page.getByRole('button', { name: /^Change role of Rae/ }).click(); await a.page.getByRole('dialog').getByRole('button', { name: 'Change role' }).click(); await settle(a.page, 900);
  await r.page.getByLabel('Organization name').fill('Rae still thinks she is admin'); await r.page.getByRole('button', { name: 'Save changes' }).click(); await r.page.waitForTimeout(1800); await r.shot('1-after-demotion-save');
  console.log('   after demotion, Rae saves: toasts', JSON.stringify(await r.page.locator('[role=status],[role=alert]').allInnerTexts()), '| now save button:', await r.page.getByRole('button', { name: 'Save changes' }).count(), '| readonly name:', await r.page.locator('input[readonly]').count(), '| note:', /Only an administrator/.test(await r.page.locator('main').innerText()));
  await a.close(); await r.close();
})();
