import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const root = path.resolve(__dirname, '../..');
const { alerts, EXTERNAL_METRICS } = require('../../ops/alerts/alerts');
const { render, OUT } = require('../../ops/alerts/generate');

const slug = (heading) => heading.trim().toLowerCase().replace(/[^a-z0-9 _-]/g, '').replace(/ /g, '-');
const runbookAnchors = fs.readFileSync(path.join(root, 'docs/RUNBOOK.md'), 'utf8')
  .split('\n').filter((line) => /^#{2,3} /.test(line)).map((line) => slug(line.replace(/^#+ /, '')));
// metrics.js is split by area (metricsTenants.js, metricsAi.js, ...): read every metrics*.js file in lib/.
const metricsSources = fs.readdirSync(path.join(root, 'backend/src/lib')).filter((f) => /^metrics.*\.js$/.test(f)).map((f) => fs.readFileSync(path.join(root, 'backend/src/lib', f), 'utf8'));
const exported = new Set(metricsSources.flatMap((src) => [...src.matchAll(/name: '([a-z_0-9]+)'/g)].map((m) => m[1])));
const slos = fs.readFileSync(path.join(root, 'docs/SLOS.md'), 'utf8');

describe('alert rules as code', () => {
  it('has unique alert names and the committed YAML matches the source', () => {
    expect(new Set(alerts.map((a) => a.alert)).size).toBe(alerts.length);
    expect(fs.readFileSync(OUT, 'utf8')).toBe(render());
  });

  it.each(alerts.map((a) => [a.alert, a]))('%s links to an existing, unique runbook section', (_name, a) => {
    expect(runbookAnchors.filter((anchor) => anchor === a.runbook)).toHaveLength(1);
    expect(render()).toContain(`docs/RUNBOOK.md#${a.runbook}`);
  });

  it.each(alerts.map((a) => [a.alert, a]))('%s only uses metrics the backend exports and names a documented SLO', (_name, a) => {
    const used = [...a.expr.matchAll(/\b(?:http|ai|queue|agent|probe|embedding|vector|retrieval|api)_[a-z0-9_]+/g)]
      .map((m) => m[0].replace(/_(bucket|sum|count)$/, ''));
    expect(used.length).toBeGreaterThan(0);
    for (const metric of used) expect(exported.has(metric) || EXTERNAL_METRICS.includes(metric), metric).toBe(true);
    expect(slos).toContain(`| ${a.slo} |`);
    expect(['page', 'ticket']).toContain(a.severity);
  });
});
