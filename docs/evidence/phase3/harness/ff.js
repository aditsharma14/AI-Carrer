// Firefox pass: every role, desktop and 360 px, the same routes as walk.js plus a Tab pass and the P2-05 / P2-12 checks.
const { firefox } = require('C:/MyCode/AI-Carrer/e2e/node_modules/playwright-core');
const { BASE, PASSWORD, SHOTS } = require('./lib'); const P = require('./personas.json');
const ROUTES = { hiring: ['/app/dashboard', '/app/jobs', '/app/jobs/new', '/app/candidates', '/app/team', '/app/settings/organization', '/app/audit-log', '/app/analytics'], seeker: ['/app/dashboard', '/app/resumes', '/app/job-matching', '/app/applications', '/app/skill-gap', '/app/learning', '/app/interview/mock'], interviewer: ['/app/dashboard', '/app/invitations'] };
(async () => {
  const b = await firefox.launch();
  for (const who of (process.argv[2] || 'admin,recruiter,hiring_manager,seeker,interviewer').split(',')) for (const w of [1280, 360]) {
    const ctx = await b.newContext({ viewport: { width: w, height: w < 500 ? 740 : 800 } }); const page = await ctx.newPage(); const errs = [];
    page.on('pageerror', (e) => errs.push(String(e).slice(0, 120))); page.on('response', (r) => { if (r.status() >= 400 && !/jobs\/matches|\/resumes|favicon/.test(r.url())) errs.push(`${r.status()} ${r.url().replace(BASE, '')}`); });
    await page.goto(BASE + '/login'); await page.getByLabel('Email').fill(P[who].email); await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: /log in/i }).click(); await page.waitForURL(/\/app/); await page.waitForLoadState('networkidle');
    if (who !== 'seeker' && who !== 'admin') { for (const i of [0, 1, 2]) { await page.locator('header button:visible').nth(i).click().catch(() => {}); const hit = page.getByRole('menuitem', { name: /Walk Org/ }); if (await hit.count()) { await hit.first().click(); break; } await page.keyboard.press('Escape'); } await page.waitForTimeout(800); }
    const set = who === 'seeker' ? ROUTES.seeker : who === 'interviewer' ? ROUTES.interviewer : ROUTES.hiring; const bad = [];
    for (const r of set) { await page.goto(BASE + r); await page.waitForLoadState('networkidle'); await page.waitForTimeout(500);
      const o = await page.evaluate(() => ({ url: location.pathname, over: document.documentElement.scrollWidth > innerWidth + 1, h: document.querySelector('h1,h2')?.innerText?.slice(0, 30) }));
      if (o.over) bad.push('OVERFLOW ' + r); if (o.url !== r && !/audit-log|analytics|team|organization|jobs|candidates/.test(r)) bad.push(`LANDED ${o.url} for ${r}`); if (o.url !== r && who !== 'interviewer' && /jobs|candidates|team|organization/.test(r)) bad.push(`LANDED ${o.url} for ${r}`); }
    // Tab pass on the first page
    await page.goto(BASE + '/app/dashboard'); await page.waitForTimeout(500); let stops = 0, noRing = 0; for (let i = 0; i < 40; i++) { await page.keyboard.press('Tab'); const d = await page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null; const cs = getComputedStyle(e); return { ring: (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== 'none') }; }); if (d) { stops++; if (!d.ring) noRing++; } }
    let extra = '';
    if (w === 360 && who === 'admin') { await page.goto(BASE + '/app/jobs/new'); await page.waitForTimeout(700); await page.evaluate(() => { document.querySelector('main').scrollTop = 1e6; window.scrollTo(0, 1e7); document.querySelectorAll('*').forEach((e) => { if (e.scrollHeight > e.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = 1e7; }); });
      extra = ' | Publish receives click: ' + await page.evaluate(() => { const bt = [...document.querySelectorAll('main button')].find((x) => x.innerText.trim() === 'Publish'); const r = bt.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return bt.contains(t); });
      await page.goto(BASE + '/app/team'); await page.waitForTimeout(800); extra += ' | Team table width ' + await page.evaluate(() => document.querySelector('main table').scrollWidth + ' in ' + innerWidth); await page.screenshot({ path: `${SHOTS}/firefox-admin-360-team.png`, fullPage: true }); }
    console.log(`firefox ${who.padEnd(14)} ${String(w).padEnd(5)} routes ${set.length} problems: ${bad.join(', ') || 'none'} | tab stops ${stops}, no focus ring ${noRing} | errors: ${errs.join(' ; ') || 'none'}${extra}`);
    await ctx.close(); }
  await b.close();
})();
