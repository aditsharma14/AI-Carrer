const { launch, dump, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'admin-move' }); const { page } = s;
  await loginAs(s, 'admin');
  await page.goto(BASE + '/app/candidates?jobId=6b2d0abc59bc62f6e44c6877'); await settle(page, 1500);
  for (let i = 0; i < 6; i++) {
    const sel = page.getByLabel('Move to stage').first();
    const opts = await sel.locator('option').allInnerTexts();
    console.log(`step ${i} options:`, JSON.stringify(opts), '| status text:', (await page.locator('main').innerText()).replace(/\s+/g, ' ').match(/(Applied|Screening|Interview|Offer|Hired|Rejected|Withdrawn)( |$)/)?.[0]);
    const next = opts.find((o) => !/Move to…/.test(o));
    if (!next) break;
    await sel.selectOption({ label: next });
    await page.getByRole('button', { name: 'Move', exact: true }).first().click(); await settle(page, 1200);
    console.log('  moved to', next, '| toast:', (await page.locator('[role=status],[role=alert]').allInnerTexts()).join('|'));
    await s.shot(`step${i}`);
    if (/rejected|hired/i.test(next)) break;
  }
  console.log(s.log.filter((l) => !/refresh|demo|401|404/.test(l)).join('\n'));
  await s.close();
})();
