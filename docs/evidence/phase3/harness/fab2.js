const { launch, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'fab2', width: 360, height: 740 }); const { page } = s;
  await loginAs(s, 'admin');
  for (const [route, label] of [['/app/jobs/new', 'Publish'], ['/app/jobs/new', 'Save as draft'], ['/app/settings/organization', 'Save changes'], ['/app/settings/profile', 'Log out of all devices']]) {
    await page.goto(BASE + route); await settle(page, 700);
    const r = await page.evaluate((label) => {
      const btn = [...document.querySelectorAll('main button')].find((b) => b.innerText.trim() === label); if (!btn) return 'no button';
      let sc = btn.parentElement; while (sc && !(sc.scrollHeight > sc.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
      (sc || document.scrollingElement).scrollTop = 1e6;
      const b = btn.getBoundingClientRect(); const cx = b.left + b.width / 2, cy = b.top + b.height / 2; const top = document.elementFromPoint(cx, cy);
      return { btn: Math.round(b.left) + ',' + Math.round(b.top) + ' ' + Math.round(b.width) + 'x' + Math.round(b.height), receivesClick: btn.contains(top), topElement: top ? (top.innerText || top.tagName).trim().slice(0, 30) : null };
    }, label);
    console.log(route, label, JSON.stringify(r));
    if (label === 'Publish') await s.shot('1-bottom');
  }
  await s.close();
})();
