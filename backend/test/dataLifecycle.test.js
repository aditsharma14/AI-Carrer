import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const { render, loadModels, schemaTtls, DOC } = require('../scripts/data-lifecycle');
const catalog = require('../src/data/lifecycle');

describe('data lifecycle catalog (S5)', () => {
  const mongoose = loadModels();
  const names = mongoose.modelNames();
  const ttls = schemaTtls(mongoose);

  it('every model has a catalog entry, and every entry names a model that exists', () => {
    expect(names.filter((n) => !catalog[n]), 'models with no entry in src/data/lifecycle.js').toEqual([]);
    expect(Object.keys(catalog).filter((n) => !names.includes(n)), 'entries for models that do not exist').toEqual([]);
  });

  it('the catalog agrees with every schema about automatic expiry (no undeclared TTL, no declared TTL that is missing)', () => {
    const disagree = names.filter((n) => catalog[n] && catalog[n].ttl !== ttls[n]).map((n) => `${n}: catalog ${catalog[n].ttl}, schema ${ttls[n]}`);
    expect(disagree).toEqual([]);
  });

  it('every entry says what ends the data', () => {
    for (const [name, entry] of Object.entries(catalog)) expect(entry.ends, name).toMatch(/\S{5}/);
  });

  it('docs/DATA_LIFECYCLE.md is exactly what the script produces', () => {
    expect(fs.readFileSync(DOC, 'utf8').replace(/\r\n/g, '\n')).toBe(render());
  });
});
