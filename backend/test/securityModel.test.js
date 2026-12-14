// R-18: the security model is checked, not just written. docs/THREAT_MODEL.md maps STRIDE per component to tests; this file
// fails when a mapped test does not exist, when a component has no entry for a STRIDE letter, and it holds the secret-scan,
// audit-ratchet and regression tests for the findings we closed.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '../..');
const { scanText, scanRepo } = require('../../ops/security/secret-scan');
const { counts, compare } = require('../../ops/security/audit-ratchet');
const doc = fs.readFileSync(path.join(ROOT, 'docs/THREAT_MODEL.md'), 'utf8').replace(/\r\n/g, '\n');

describe('threat model (docs/THREAT_MODEL.md)', () => {
  const rows = doc.split('\n').filter((l) => /^\| (API|Queue|Worker|AI service|Web app|MongoDB|Redis|Release)/.test(l));
  it('has a row per component, with all six STRIDE columns filled', () => {
    expect(rows.length).toBeGreaterThanOrEqual(8);
    for (const row of rows) {
      const cells = row.split('|').slice(1, -1).map((c) => c.trim());
      expect(cells.length, row).toBe(7);
      cells.forEach((c) => expect(c.length, row).toBeGreaterThan(0));
    }
  });
  it('every test file or script it cites exists', () => {
    const cited = [...doc.matchAll(/`((?:backend|ops|frontend|ai_service|e2e|\.github)\/[\w./-]+)`/g)].map((m) => m[1]);
    expect(cited.length).toBeGreaterThan(15);
    expect(cited.filter((f) => !fs.existsSync(path.join(ROOT, f)))).toEqual([]);
  });
  it('every gap is explicit ("GAP:") and none is a silent blank', () => {
    expect(doc).toMatch(/GAP:/);
  });
});

describe('secret scan', () => {
  it('finds each kind of secret and ignores ordinary text', () => {
    expect(scanText('-----BEGIN ' + 'RSA PRIVATE KEY-----')).toContain('private-key');
    expect(scanText(`k=AKIA${'A'.repeat(16)}`)).toContain('aws-access-key');
    expect(scanText(`t=ghp_${'a'.repeat(36)}`)).toContain('github-token');
    expect(scanText('mongodb://admin:' + 'hunter22pw' + '@db.internal.corp/app')).toContain('url-credentials');
    expect(scanText('mongodb://localhost:27017/x and https://example.org/path')).toEqual([]);
  });
  it('the repository has no un-allowlisted findings', () => {
    const allowFile = path.join(ROOT, 'ops/security/secret-scan-allow.json');
    const allow = JSON.parse(fs.readFileSync(allowFile, 'utf8')).allow;
    allow.forEach((e) => expect(e.reason.length).toBeGreaterThan(10));
    expect(scanRepo(new Set(allow.map((e) => e.path)))).toEqual([]);
  });
});

describe('audit ratchet', () => {
  it('counts severities and gates only high and critical', () => {
    expect(counts({ metadata: { vulnerabilities: { moderate: 3, high: 1 } } })).toMatchObject({ moderate: 3, high: 1, critical: 0 });
    const base = { backend: { high: 0, critical: 0 }, frontend: { high: 0, critical: 1 } };
    expect(compare({ backend: { high: 0, critical: 0, moderate: 99 }, frontend: { high: 0, critical: 1 } }, base)).toEqual([]);
    expect(compare({ backend: { high: 1, critical: 0 }, frontend: { high: 0, critical: 1 } }, base)).toHaveLength(1);
    expect(compare({ backend: { high: 0, critical: 0 }, frontend: { high: 0, critical: 2 } }, base)).toHaveLength(1);
  });
  it('the committed baseline lists both packages', () => {
    const b = JSON.parse(fs.readFileSync(path.join(ROOT, 'ops/security/audit-baseline.json'), 'utf8'));
    expect(Object.keys(b)).toEqual(expect.arrayContaining(['backend', 'frontend']));
  });
});

describe('closed findings each keep a regression test', () => {
  const CLOSED = {
    'oversized or malformed JSON answered 500 (R5)': 'test/securityHardening.test.js',
    'sign-up wrote no audit event (R7)': 'test/auditCoverage.test.js',
    'worker AI cost attributed to no tenant (task 0)': 'test/workerTenantAttribution.test.js',
    'list pages showed empty state on failure (17)': '../frontend/src/test/screens.test.jsx',
    'MASK_PROTECTED_ATTRIBUTES undeclared in the env schema (19)': 'test/docsAsTests.test.js',
  };
  it.each(Object.entries(CLOSED))('%s -> %s', (_finding, file) => {
    expect(fs.existsSync(path.join(__dirname, '..', file)), file).toBe(true);
  });
});
