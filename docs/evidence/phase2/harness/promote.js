const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const a = await launch({ label: 'promote' }); const { page } = a;
  await loginAs(a, 'admin');
  await page.goto(BASE + '/app/team'); await settle(page, 900);
  await page.getByRole('combobox', { name: 'Role of Rae Recruiter' }).selectOption('org_admin'); await page.waitForTimeout(500);
  await a.shot('1-confirm');
  console.log('dialog:', (await page.getByRole('dialog').innerText()).replace(/\s+/g, ' '));
  console.log('focus in dialog:', await page.evaluate(() => !!document.activeElement.closest('[role=dialog]')));
  await page.getByRole('button', { name: 'Change role' }).click(); await settle(page, 1000);
  console.log('toast:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'));
  console.log('select now:', await page.getByRole('combobox', { name: 'Role of Rae Recruiter' }).inputValue());
  await a.close();
})();
