const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'kbd2' }); const { page } = s; await loginAs(s, 'admin');
  await page.goto(BASE + '/app/team'); await settle(page, 700);
  const sel = page.getByRole('combobox', { name: 'Role of Rae Recruiter' }); await sel.focus();
  console.log('Rae role now:', await sel.inputValue());
  await page.keyboard.press('ArrowDown'); await page.waitForTimeout(500);
  const dlg = page.getByRole('dialog');
  console.log('after ONE ArrowDown: dialog open?', await dlg.count(), '|', (await dlg.allInnerTexts()).join('').replace(/\s+/g, ' ').slice(0, 120), '| focus in dialog:', await page.evaluate(() => !!document.activeElement.closest('[role=dialog]')));
  await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  console.log('after Escape: dialog?', await dlg.count(), '| select shows:', await sel.inputValue(), '| focus returns to select?', await page.evaluate(() => document.activeElement?.getAttribute('aria-label')));
  await s.close();
})();
