const { chromium } = require('C:/MyCode/AI-Carrer/e2e/node_modules/playwright-core');
const fs = require('fs');
const BASE = 'http://localhost:4100';
const SHOTS = 'C:/MyCode/AI-Carrer/docs/evidence/phase2/shots';
fs.mkdirSync(SHOTS, { recursive: true });
const PASSWORD = 'Correct-Horse-Battery-9';
const tag = () => Math.random().toString(16).slice(2, 8);

async function launch({ width = 1280, height = 800, label = 'x' } = {}) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const log = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) log.push(`[console.${m.type()}] ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => log.push(`[pageerror] ${String(e).slice(0, 300)}`));
  page.on('response', (r) => { if (r.status() >= 400 && !/favicon/.test(r.url())) log.push(`[http ${r.status()}] ${r.request().method()} ${r.url().replace(BASE, '')}`); });
  page.on('requestfailed', (r) => log.push(`[requestfailed] ${r.method()} ${r.url().replace(BASE, '')} ${r.failure()?.errorText}`));
  const shot = async (name) => { await page.screenshot({ path: `${SHOTS}/${label}-${name}.png`, fullPage: true }); };
  return { browser, context, page, log, shot, close: () => browser.close() };
}

// What a person sees and can operate: headings, buttons, links, fields (by accessible name).
async function dump(page) {
  return page.evaluate(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.getAttribute('placeholder') || e.getAttribute('name') || e.id || '').trim().replace(/\s+/g, ' ').slice(0, 70);
    const pick = (sel) => [...document.querySelectorAll(sel)].filter(vis).map(name).filter(Boolean);
    return {
      url: location.pathname + location.search + location.hash,
      h: pick('h1,h2,h3'),
      buttons: pick('button,[role=button]'),
      links: pick('a[href]'),
      fields: [...document.querySelectorAll('input,select,textarea')].filter(vis).map((e) => `${e.tagName.toLowerCase()}${e.type ? ':' + e.type : ''}[${(e.labels?.[0]?.innerText || e.getAttribute('aria-label') || e.name || e.id || e.placeholder || '').trim().slice(0, 40)}]=${e.type === 'password' ? '…' : String(e.value).slice(0, 25)}`),
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1 ? `${document.documentElement.scrollWidth}>${window.innerWidth}` : false,
    };
  });
}
module.exports = { launch, dump, BASE, PASSWORD, tag, SHOTS };
