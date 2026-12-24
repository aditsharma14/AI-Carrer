const { launch, dump, BASE, PASSWORD, tag } = require('./lib');
const { settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'acct' }); const { page } = s;
  const email = `throw-${tag()}@p2.example.com`;
  await page.goto(BASE + '/signup'); await page.getByLabel('Full name').fill('Throw Away'); await page.getByLabel('Email').fill(email); await page.getByLabel(/workspace/i).fill('Throw space'); await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: 'Create account' }).click(); await page.waitForURL(/\/app/); await settle(page, 600);
  await page.goto(BASE + '/app/settings/account'); await settle(page, 700);
  // export without password
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), page.getByRole('button', { name: 'Download my data' }).click()]);
  await page.waitForTimeout(800); console.log('export without password: download?', !!dl, '| text:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join('|') || (await page.locator('main').innerText()).match(/(password|required)[^.]{0,50}/i)?.[0]);
  await page.getByLabel('Confirm your password').fill(PASSWORD);
  const [dl2] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }).catch(() => null), page.getByRole('button', { name: 'Download my data' }).click()]);
  console.log('export with password: download?', !!dl2, dl2 ? dl2.suggestedFilename() : '');
  // delete
  await page.getByRole('button', { name: 'Delete my account…' }).click(); await page.waitForTimeout(500); await s.shot('1-delete-dialog');
  console.log('delete dialog:', (await page.getByRole('dialog').innerText()).replace(/\s+/g, ' ').slice(0, 300), '| fields:', JSON.stringify((await dump(page)).fields));
  await s.close();
})();
