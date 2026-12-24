const { launch, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
(async () => {
  const s = await launch({ label: 'fab', width: 360, height: 740 }); const { page } = s;
  await loginAs(s, 'admin');
  for (const route of ['/app/jobs/new', '/app/settings/organization', '/app/settings/profile', '/app/team']) {
    await page.goto(BASE + route); await settle(page, 700);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await page.waitForTimeout(300);
    const r = await page.evaluate(() => { const fab = [...document.querySelectorAll('button')].find((b) => /feedback/i.test(b.innerText) && getComputedStyle(b).position === 'fixed'); const fr = fab.getBoundingClientRect(); const out = []; for (const b of document.querySelectorAll('main button, main a')) { const r = b.getBoundingClientRect(); if (r.width && r.height && r.right > fr.left && r.left < fr.right && r.bottom > fr.top && r.top < fr.bottom) out.push((b.innerText || b.getAttribute('aria-label') || '').trim().slice(0, 30)); } return out; });
    console.log(route, 'controls under the Feedback button at the bottom of the page:', JSON.stringify(r));
    if (route === '/app/jobs/new') await s.shot('1-jobform-bottom');
  }
  await s.close();
})();
