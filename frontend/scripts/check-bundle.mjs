// R-17. Bundle budget: gzip sizes of the built JavaScript (dist/assets) against a committed budget. Run after `vite build`:
//   node scripts/check-bundle.mjs            check (exit 1 over budget)
//   node scripts/check-bundle.mjs --print    show the measured sizes
// The budget sits a little above the measured size on 2026-12-14 and only ever goes DOWN (lower it when a build gets smaller; raising it
// needs a reason in the commit). It catches an accidental heavy dependency, not a 2% drift.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// totalJs raised 385 -> 390 on 2026-12-25 (decided by the owner): measured 382.5 kB at 3d2a1ea, 388.6 kB at bdc7c7b. No new dependency; the entry file
// went DOWN (109.6 -> 109.1 kB); the growth is the Phase 3 features (remembered organization, drafts and the leave-page guard, the capability table,
// audit sentences, invitation signup). Do not raise it again: if a build is over 390, find the file that grew.
const BUDGET_KB = { entry: 110, largestOtherChunk: 112, totalJs: 390 };
const dir = path.resolve(import.meta.dirname, '../dist/assets');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
const gzipKb = (f) => zlib.gzipSync(fs.readFileSync(path.join(dir, f))).length / 1024;
const sizes = files.map((f) => ({ f, kb: gzipKb(f) })).sort((a, b) => b.kb - a.kb);
const entry = sizes.find((s) => s.f.startsWith('index-'));
const others = sizes.filter((s) => s !== entry);
const measured = { entry: entry?.kb ?? 0, largestOtherChunk: others[0]?.kb ?? 0, totalJs: sizes.reduce((n, s) => n + s.kb, 0) };

console.log(`JS files: ${files.length}`);
for (const [k, v] of Object.entries(measured)) console.log(`${k}: ${v.toFixed(1)} kB gzip (budget ${BUDGET_KB[k]} kB)${k === 'largestOtherChunk' ? `  [${others[0]?.f}]` : ''}`);
const over = Object.entries(measured).filter(([k, v]) => v > BUDGET_KB[k]);
if (!process.argv.includes('--print') && over.length) {
  console.error(`bundle budget exceeded: ${over.map(([k, v]) => `${k} ${v.toFixed(1)} > ${BUDGET_KB[k]} kB`).join('; ')}`);
  process.exit(1);
}
