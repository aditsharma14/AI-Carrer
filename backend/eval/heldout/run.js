// node eval/heldout/run.js [--json]  (from backend/): the held-out masking set against maskResumeText and maskForProvider.
const path = require('path');
const { items } = require('./maskingHeldOut');
const { maskResumeText, maskForProvider } = require(path.resolve(__dirname, '../../src/ai/privacy/maskAttributes'));
const fns = [['maskResumeText', (t) => maskResumeText(t, { enabled: true })], ['maskForProvider', (t) => maskForProvider(t, { enabled: true })]];
for (const [name, fn] of fns) {
  const per = {}; const missed = []; const altered = [];
  for (const it of items) {
    const out = fn(it.text);
    for (const [cat, s] of it.secrets) { per[cat] = per[cat] || { total: 0, survived: 0 }; per[cat].total++; if (out.includes(s)) { per[cat].survived++; missed.push(`${cat}: ${s}`); } }
    for (const k of it.keep) if (!out.includes(k)) altered.push(`${k}   (in: ${it.text.slice(0, 60)} -> ${out.slice(0, 80)})`);
  }
  const keepTotal = items.reduce((n, i) => n + i.keep.length, 0);
  console.log(`== ${name}: ${items.length} texts`);
  for (const [c, x] of Object.entries(per)) console.log(`${c}: ${x.survived}/${x.total} survived`);
  console.log(`false positives: ${altered.length}/${keepTotal} keep-strings changed`);
  console.log('survivors:\n  ' + (missed.join('\n  ') || '(none)'));
  console.log('false positives:\n  ' + (altered.join('\n  ') || '(none)') + '\n');
}
