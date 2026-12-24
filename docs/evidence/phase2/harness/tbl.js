const { launch, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'tbl', width: 360, height: 740 }); const { page } = s;
  await loginAs(s, 'admin');
  for (const [route, pre] of [['/app/team'], ['/app/jobs', 'open'], ['/app/candidates?jobId=6b2d0abc59bc62f6e44c6877']]) {
    await page.goto(BASE + route); if (pre) await page.locator('select').first().selectOption(pre); await settle(page, 900);
    const r = await page.evaluate(() => { const t = document.querySelector('main table'); if (!t) return 'no table'; let sc = t.parentElement; while (sc && sc !== document.body && !(sc.scrollWidth > sc.clientWidth + 2)) sc = sc.parentElement; const cs = sc && getComputedStyle(sc); return { tableW: t.scrollWidth, containerClient: sc?.clientWidth, containerScrollable: !!sc && /auto|scroll/.test(cs.overflowX), overflowX: cs?.overflowX, hiddenCols: [...t.querySelectorAll('th')].map((th) => th.innerText.trim() + ':' + (th.getBoundingClientRect().left >= innerWidth ? 'OFFSCREEN' : 'ok')).join(' ') }; });
    console.log(route, JSON.stringify(r));
  }
  await s.close();
})();
