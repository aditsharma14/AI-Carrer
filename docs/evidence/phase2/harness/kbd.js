const { launch, BASE } = require('./lib');
const { loginAs, settle } = require('./ui');
const desc = () => { const e = document.activeElement; if (!e || e === document.body) return null; const cs = getComputedStyle(e); const r = e.getBoundingClientRect(); return { tag: e.tagName.toLowerCase(), name: (e.getAttribute('aria-label') || e.innerText || e.getAttribute('placeholder') || e.name || '').trim().replace(/\s+/g, ' ').slice(0, 40), ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 || /rgb/.test(cs.boxShadow) && cs.boxShadow !== 'none', inView: r.top >= 0 && r.bottom <= innerHeight + 1 }; };
async function tabThrough(page, max = 80) {
  const seen = []; 
  await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
  for (let i = 0; i < max; i++) { await page.keyboard.press('Tab'); const d = await page.evaluate(desc); if (!d) { seen.push(null); continue; } const key = d.tag + ':' + d.name; if (seen.some((x) => x && x.key === key && x.i < i - 1) && seen.filter((x) => x && x.key === key).length > 1) break; seen.push({ ...d, key, i }); }
  return seen.filter(Boolean);
}
async function interactive(page) {
  return page.evaluate(() => { const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; }; return [...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[role=button],[tabindex]')].filter(vis).filter((e) => e.tabIndex >= 0 && !e.disabled).map((e) => (e.tagName.toLowerCase() + ':' + (e.getAttribute('aria-label') || e.innerText || e.getAttribute('placeholder') || e.name || '').trim().replace(/\s+/g, ' ').slice(0, 40))); });
}
module.exports = { tabThrough, interactive };
if (require.main === module) (async () => {
  const [who, route] = [process.argv[2], process.argv[3]];
  const s = await launch({ label: 'kbd' }); const { page } = s;
  if (who !== 'anon') await loginAs(s, who); 
  await page.goto(BASE + route); await settle(page, 900);
  const seen = await tabThrough(page, 70); const all = await interactive(page);
  const reached = new Set(seen.map((x) => x.key));
  console.log(route, 'tab stops:', seen.length, '| interactive:', all.length);
  console.log('no focus ring:', seen.filter((x) => !x.ring).map((x) => x.key).join(' ; ') || 'none');
  console.log('never reached:', all.filter((k) => !reached.has(k)).join(' ; ') || 'none');
  await s.close();
})();
