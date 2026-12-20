// Lighthouse lab run of the built frontend (vite preview), mobile preset with Lighthouse's default simulated throttling. Each public page is
// measured RUNS times and the median of each number is kept, because one run moves by a few percent. Prints a table, writes JSON, and
// fails when a budget in budgets.json is missed.
//   node lighthouse/run.mjs [--write-measurement <file>]
// Needs the preview server on BASE_URL (default http://localhost:4173) and Playwright's chromium (npx playwright install chromium).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { launch } from 'chrome-launcher';
import lighthouse from 'lighthouse';

const require = createRequire(import.meta.url);
const { chromium } = require('@playwright/test');
const BASE_URL = process.env.BASE_URL || 'http://localhost:4173';
const RUNS = 3;
const PAGES = ['/', '/features', '/pricing', '/login'];
const budgets = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'budgets.json'), 'utf8'));

const median = (/** @type {number[]} */ xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const chrome = await launch({
  chromePath: chromium.executablePath(),
  chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu'],
});
const results = /** @type {Record<string, Record<string, number>>} */ ({});
try {
  for (const page of PAGES) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      const r = await lighthouse(BASE_URL + page, { port: chrome.port, logLevel: 'error', output: 'json' }, undefined);
      const lhr = /** @type {any} */ (r).lhr;
      const a = lhr.audits;
      runs.push({
        performance: Math.round(lhr.categories.performance.score * 100),
        accessibility: Math.round(lhr.categories.accessibility.score * 100),
        bestPractices: Math.round(lhr.categories['best-practices'].score * 100),
        seo: Math.round(lhr.categories.seo.score * 100),
        fcpMs: Math.round(a['first-contentful-paint'].numericValue),
        lcpMs: Math.round(a['largest-contentful-paint'].numericValue),
        tbtMs: Math.round(a['total-blocking-time'].numericValue),
        cls: Number(a['cumulative-layout-shift'].numericValue.toFixed(3)),
        transferKb: Math.round(a['total-byte-weight'].numericValue / 1024),
      });
    }
    results[page] = Object.fromEntries(Object.keys(runs[0]).map((k) => [k, median(runs.map((r) => /** @type {any} */ (r)[k]))]));
  }
} finally {
  await chrome.kill();
}

let failed = 0;
for (const [page, m] of Object.entries(results)) {
  console.log(page, JSON.stringify(m));
  for (const [metric, rule] of Object.entries(budgets)) {
    const value = m[metric];
    const bad = 'min' in rule ? value < rule.min : value > rule.max;
    if (bad) {
      failed++;
      console.log(`  FAIL ${page} ${metric}: ${value} (${'min' in rule ? 'min ' + rule.min : 'max ' + rule.max})`);
    }
  }
}
const out = process.argv.indexOf('--write-measurement');
if (out > 0) fs.writeFileSync(process.argv[out + 1], JSON.stringify({ measuredWith: `lighthouse ${require('lighthouse/package.json').version}, mobile preset, median of ${RUNS} runs`, results }, null, 2) + '\n');
if (failed) {
  console.log(`${failed} budget(s) missed`);
  process.exit(1);
}
console.log('all budgets met');
