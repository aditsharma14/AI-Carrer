const fs = require('fs');
const { chromium } = require('C:/MyCode/AI-Carrer/e2e/node_modules/playwright-core');
const { dump, BASE, SHOTS } = require('./lib');
const ROUTES = {
  common: ['/app/dashboard', '/app/invitations', '/app/settings/profile', '/app/settings/account', '/app/applications'],
  seeker: ['/app/resumes', '/app/resumes/new', '/app/coach', '/app/job-matching', '/app/skill-gap', '/app/career-roadmap', '/app/learning', '/app/interview/mock'],
  hiring: ['/app/jobs', '/app/jobs/new', '/app/candidates', '/app/candidate-search', '/app/screening', '/app/interview-generator', '/app/analytics', '/app/team', '/app/settings/organization', '/app/audit-log', '/app/feedback'],
};
const audit = () => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const nameOf = (e) => (e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') && document.getElementById(e.getAttribute('aria-labelledby'))?.innerText || e.labels?.[0]?.innerText || e.getAttribute('title') || '').trim();
  const unlabeled = [...document.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(vis).filter((e) => !nameOf(e)).map((e) => `${e.tagName.toLowerCase()}[name=${e.name || e.id || e.placeholder}]`);
  const noName = [...document.querySelectorAll('button,a[href],[role=button]')].filter(vis).filter((e) => !(e.innerText || '').trim() && !nameOf(e)).map((e) => e.outerHTML.slice(0, 80));
  const text = document.body.innerText;
  const bad = [...text.matchAll(/\b(undefined|NaN|\[object Object\]|Invalid Date|null)\b/g)].map((m) => m[0]);
  const enums = [...new Set([...text.matchAll(/\b(org_admin|hiring_manager|full_time|part_time|STALE_EDIT|NOT_FOUND|BAD_REQUEST)\b/g)].map((m) => m[0]))];
  const wide = window.innerWidth <= 400 ? [...document.querySelectorAll('body *')].filter(vis).filter((e) => e.getBoundingClientRect().right > window.innerWidth + 2 && !e.closest('[class*=overflow-x]') ).slice(0, 4).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 40)}`) : [];
  const small = window.innerWidth <= 400 ? [...document.querySelectorAll('button,a[href],input,select')].filter(vis).filter((e) => { const r = e.getBoundingClientRect(); return r.height < 24 || r.width < 24; }).length : 0;
  return { unlabeled, noName, bad, enums, wide, small, bodyStart: text.trim().replace(/\s+/g, ' ').slice(0, 160) };
};
(async () => {
  const [persona, width] = [process.argv[2], Number(process.argv[3] || 1280)];
  const set = [...ROUTES.common, ...(persona === 'seeker' ? ROUTES.seeker : persona === 'admin' ? [...ROUTES.hiring, ...ROUTES.seeker] : [...ROUTES.hiring, ...ROUTES.seeker])];
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 740 : 800 } });
  const page = await ctx.newPage();
  const P = require('./personas.json');
  let log = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) log.push(`[console.${m.type()}] ${m.text().slice(0, 200)}`); });
  page.on('pageerror', (e) => log.push(`[pageerror] ${String(e).slice(0, 200)}`));
  page.on('response', (r) => { if (r.status() >= 400 && !/favicon|auth\/refresh/.test(r.url())) log.push(`[http ${r.status()}] ${r.request().method()} ${r.url().replace(BASE, '')}`); });
  const rows = [];
  await page.goto(BASE + '/login'); await page.waitForLoadState('networkidle');
  await page.getByLabel('Email').fill(P[persona].email); await page.getByLabel('Password').fill('Correct-Horse-Battery-9');
  await page.getByRole('button', { name: /log in/i }).click();
  await page.waitForURL(/\/app/); await page.waitForLoadState('networkidle'); await page.waitForTimeout(500);
  if (persona !== 'seeker' && persona !== 'admin') {
    await page.locator('header button:visible').first().click({ timeout: 8000 }).catch(async () => { await page.getByRole('button', { name: 'Open menu' }).click(); }); await page.getByText(/Walk Org/).first().click(); await page.waitForTimeout(1200);
  }
  for (const route of set) {
    log = [];
    await page.goto(BASE + route); await page.waitForLoadState('networkidle'); await page.waitForTimeout(700);
    const d = await dump(page);
    const a = await page.evaluate(audit);
    const file = `${persona}-${width}-${route.replace(/\//g, '_')}.png`;
    await page.screenshot({ path: `${SHOTS}/${file}`, fullPage: true });
    rows.push({ route, landed: d.url, h: d.h, overflowX: d.overflowX, log: [...log], ...a, file });
  }
  fs.writeFileSync(`walk-${persona}-${width}.json`, JSON.stringify(rows, null, 1));
  for (const r of rows) {
    const flags = [r.landed !== r.route && `LANDED ${r.landed}`, r.overflowX && `OVERFLOW ${r.overflowX}`, r.unlabeled.length && `UNLABELED ${r.unlabeled.join(',')}`, r.noName.length && `NONAME ${r.noName.length}`, r.bad.length && `BADTEXT ${r.bad}`, r.enums.length && `ENUM ${r.enums}`, r.wide.length && `WIDE ${r.wide.join(',')}`, r.small && `SMALL ${r.small}`, r.log.length && `LOG ${r.log.join(' ; ')}`].filter(Boolean);
    console.log(`${r.route.padEnd(34)} h=[${r.h.slice(0, 2).join('|')}] ${flags.join('  ')}`);
  }
  await browser.close();
})();
