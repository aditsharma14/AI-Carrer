import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
process.env.MONGODB_URI ||= 'mongodb://contract.invalid/none';
process.env.JWT_ACCESS_SECRET ||= 'x';
process.env.JWT_REFRESH_SECRET ||= 'x';
const { validate } = require('../src/lib/jsonSchema');
const { diffSkills } = require('../src/ai/services/jobMatcher.service');
const { scoreJobsLocal } = require('../src/modules/retrieval/seekerMatching');
const { rankHybridLocal } = require('../src/modules/retrieval/hybridRank');
const stubProvider = require('../src/ai/client/providers/stubProvider');
const { CAPABILITIES } = require('../src/ai/serviceClient');

// The same files the Python tests read (ai_service/tests/service/test_contracts.py).
const SOURCE = path.resolve(__dirname, '../../ai_service/contracts');
const MIRROR = path.resolve(__dirname, '../src/ai/contracts');
const read = (dir, file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
const exampleFiles = fs.readdirSync(path.join(SOURCE, 'examples')).filter((f) => f.endsWith('.json')).sort();
const docs = exampleFiles.map((f) => read(path.join(SOURCE, 'examples'), f));
const errorSchema = read(SOURCE, 'error.schema.json');

// What the JavaScript implementation produces for an example request: the examples' responses were RECORDED from these.
const local = {
  'POST /v1/match/skills': (r) => diffSkills(r.resumeSkills, r.jobSkills),
  'POST /v1/match/score-jobs': (r) => ({ results: scoreJobsLocal(r) }),
  'POST /v1/embed': async (r) => ({ model: 'stub', dimensions: 64, vectors: await stubProvider.embedMany(r.texts) }),
  'POST /v1/retrieval/hybrid': (r) => rankHybridLocal({ query: r.query, chunks: r.chunks, vectorChunkIds: r.vectorHits ? r.vectorHits.map((h) => h.id) : null }),
};

describe('AI service contracts (shared with the Python tests)', () => {
  it('the API image mirror is byte-identical to ai_service/contracts', () => {
    const files = fs.readdirSync(SOURCE).filter((f) => f.endsWith('.schema.json'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      expect(fs.readFileSync(path.join(MIRROR, f), 'utf8'), `${f} differs: run node scripts/sync-contracts.js`).toBe(fs.readFileSync(path.join(SOURCE, f), 'utf8'));
    }
    expect(fs.readdirSync(MIRROR).filter((f) => f.endsWith('.schema.json')).sort()).toEqual(files.sort());
  });

  it('every capability the client can call has schemas and an example file, and vice versa', () => {
    const fromClient = Object.values(CAPABILITIES).map((c) => `${c.request}|${c.response}`).sort();
    const fromExamples = docs.map((d) => `${d.requestSchema}|${d.responseSchema}`).sort();
    expect(fromClient).toEqual(fromExamples);
    for (const c of Object.values(CAPABILITIES)) expect(fs.existsSync(path.join(MIRROR, c.request)) && fs.existsSync(path.join(MIRROR, c.response))).toBe(true);
  });

  for (const doc of docs) {
    const requestSchema = read(SOURCE, doc.requestSchema);
    const responseSchema = read(SOURCE, doc.responseSchema);

    describe(doc.endpoint, () => {
      for (const c of doc.cases) {
        it(`valid example conforms and the JavaScript implementation reproduces it: ${c.name}`, async () => {
          expect(validate(requestSchema, c.request)).toEqual([]);
          expect(validate(responseSchema, c.response)).toEqual([]);
          if (doc.reproducedBy) return; // provider-backed: scripted traces prove the behaviour (test/aiLlm*.test.js), the shape is proved here
          expect(JSON.parse(JSON.stringify(await local[doc.endpoint](c.request)))).toEqual(c.response);
        });
      }
      for (const c of doc.invalidRequests) {
        it(`invalid example is rejected: ${c.name}`, () => {
          expect(validate(requestSchema, c.request).length).toBeGreaterThan(0);
        });
      }
    });
  }

  it('error bodies need a known code', () => {
    expect(validate(errorSchema, { error: { code: 'unauthorized', message: 'x', requestId: 'r' } })).toEqual([]);
    expect(validate(errorSchema, { error: { code: 'made_up', message: 'x' } }).length).toBe(1);
  });

  it('the validator reports type, bounds and unexpected fields without echoing values', () => {
    const requestSchema = read(SOURCE, 'match.skills.request.schema.json');
    const secretish = 'SECRET-RESUME-TEXT';
    const errors = validate(requestSchema, { resumeSkills: [secretish, 7], jobSkills: 'nope', extra: secretish });
    expect(errors.map((e) => e.path).sort()).toEqual(['$.extra', '$.jobSkills', '$.resumeSkills[1]']);
    expect(JSON.stringify(errors)).not.toContain(secretish);
    expect(validate(requestSchema, { resumeSkills: Array(201).fill('a'), jobSkills: [] })[0].message).toMatch(/more than 200/);
    expect(validate(requestSchema, { resumeSkills: [''], jobSkills: [] })[0].message).toMatch(/shorter than 1/);
  });

  it('the validator handles nullable types, nested items and integers', () => {
    const schema = { type: 'object', required: ['a'], properties: { a: { type: ['string', 'null'] }, b: { type: 'integer', minimum: 0, maximum: 100 } } };
    expect(validate(schema, { a: null, b: 5 })).toEqual([]);
    expect(validate(schema, { a: 1 }).length).toBe(1);
    expect(validate(schema, { a: 'x', b: 1.5 }).length).toBe(1);
    expect(validate(schema, { a: 'x', b: 101 }).length).toBe(1);
  });
});
