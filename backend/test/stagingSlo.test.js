import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// R8: the targets the staging load test asserts are the proposed SLOs in docs/SLOS.md, not numbers picked to pass.
const script = fs.readFileSync(path.resolve(__dirname, '../scripts/staging-load.js'), 'utf8');
const slos = fs.readFileSync(path.resolve(__dirname, '../../docs/SLOS.md'), 'utf8');
const workflow = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/staging.yml'), 'utf8');

describe('staging load test (R8)', () => {
  it('asserts the SLOs documented in docs/SLOS.md', () => {
    expect(script).toMatch(/availability: 0\.995/);
    expect(slos).toMatch(/99\.5% of requests are not 5xx/);
    expect(script).toMatch(/p95Ms: 2000/);
    expect(slos).toMatch(/under 2 s/);
    expect(script).toMatch(/jobTerminalMs: 120_000/);
    expect(slos).toMatch(/within 120 s/);
  });
  it('fails the run on a violation, and on a load that never exercised the jobs SLO', () => {
    expect(script).toMatch(/process\.exit\(1\)/);
    expect(script).toContain('the jobs SLO was not exercised');
    expect(script).toContain('rate limited (429)');
  });
  it('the workflow runs E2E before the load test, publishes nothing, and labels the numbers', () => {
    expect(workflow.indexOf('playwright test')).toBeLessThan(workflow.indexOf('staging-load.js'));
    expect(workflow).not.toMatch(/push: true|docker login|gh release/);
    expect(workflow).toContain('CI runner, not production');
    expect(script).toContain('CI runner, not production');
  });
});
