import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { pathRegex, matrix } = require('../scripts/route-coverage');
const baseline = require('../route-coverage-baseline.json');

describe('route coverage matrix', () => {
  it('matches a route path with parameters, in quotes or a template, and not a longer path', () => {
    const re = pathRegex('/jobs/:jobId/status');
    expect(re.test("get('/jobs/abc123/status')")).toBe(true);
    expect(re.test('`/jobs/${id}/status`')).toBe(true);
    expect(re.test("'/jobs/abc/statuses'")).toBe(false);
  });
  it('no route loses its test, and the committed matrix is not stale', () => {
    const rows = matrix();
    const none = rows.filter((r) => r.files.length === 0).map((r) => `${r.method} ${r.path}`);
    expect(rows.length).toBe(baseline.routes);
    expect(none.filter((k) => !baseline.uncoveredRoutes.includes(k))).toEqual([]);
    expect(none.length).toBe(baseline.uncovered); // fewer is an improvement: regenerate with --write
    const doc = fs.readFileSync(path.resolve(__dirname, '../../docs/ROUTE_COVERAGE.md'), 'utf8');
    expect(doc).toContain(`Routes: ${rows.length}.`);
    expect((doc.match(/\*\*none\*\*/g) || []).length).toBe(none.length);
  }, 30_000); // 2.5 s alone: it loads the whole app and reads every test file, and a full run on a busy machine went past the default 5 s (audit round 2)
});
