import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { validate } = require('../src/lib/jsonSchema');

// The same files the Python tests read (ai_service/tests/service/test_contracts.py).
const SOURCE = path.resolve(__dirname, '../../ai_service/contracts');
const MIRROR = path.resolve(__dirname, '../src/ai/contracts');
const read = (dir, file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
const doc = read(path.join(SOURCE, 'examples'), 'match.skills.json');
const requestSchema = read(SOURCE, doc.requestSchema);
const responseSchema = read(SOURCE, doc.responseSchema);
const errorSchema = read(SOURCE, 'error.schema.json');

describe('AI service contracts (shared with the Python tests)', () => {
  it('the API image mirror is byte-identical to ai_service/contracts', () => {
    const files = fs.readdirSync(SOURCE).filter((f) => f.endsWith('.schema.json'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      expect(fs.readFileSync(path.join(MIRROR, f), 'utf8'), `${f} differs: run node scripts/sync-contracts.js`).toBe(fs.readFileSync(path.join(SOURCE, f), 'utf8'));
    }
    expect(fs.readdirSync(MIRROR).filter((f) => f.endsWith('.schema.json')).sort()).toEqual(files.sort());
  });

  for (const c of doc.cases) {
    it(`valid example conforms: ${c.name}`, () => {
      expect(validate(requestSchema, c.request)).toEqual([]);
      expect(validate(responseSchema, c.response)).toEqual([]);
    });
  }

  for (const c of doc.invalidRequests) {
    it(`invalid example is rejected: ${c.name}`, () => {
      expect(validate(requestSchema, c.request).length).toBeGreaterThan(0);
    });
  }

  it('the Node JS implementation produces every example response (the goldens come from the JS)', () => {
    process.env.MONGODB_URI ||= 'mongodb://contract.invalid/none';
    process.env.JWT_ACCESS_SECRET ||= 'x';
    process.env.JWT_REFRESH_SECRET ||= 'x';
    const { diffSkills } = require('../src/ai/services/jobMatcher.service');
    for (const c of doc.cases) {
      expect(diffSkills(c.request.resumeSkills, c.request.jobSkills)).toEqual(c.response);
    }
  });

  it('error bodies need a known code', () => {
    expect(validate(errorSchema, { error: { code: 'unauthorized', message: 'x', requestId: 'r' } })).toEqual([]);
    expect(validate(errorSchema, { error: { code: 'made_up', message: 'x' } }).length).toBe(1);
  });

  it('the validator reports type, bounds and unexpected fields without echoing values', () => {
    const secretish = 'SECRET-RESUME-TEXT';
    const errors = validate(requestSchema, { resumeSkills: [secretish, 7], jobSkills: 'nope', extra: secretish });
    expect(errors.map((e) => e.path).sort()).toEqual(['$.extra', '$.jobSkills', '$.resumeSkills[1]']);
    expect(JSON.stringify(errors)).not.toContain(secretish);
    expect(validate(requestSchema, { resumeSkills: Array(201).fill('a'), jobSkills: [] })[0].message).toMatch(/more than 200/);
    expect(validate(requestSchema, { resumeSkills: [''], jobSkills: [] })[0].message).toMatch(/shorter than 1/);
  });
});
