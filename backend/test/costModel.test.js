import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const { render, features, DOC } = require('../scripts/cost-model');

describe('cost model (S3)', () => {
  it('docs/COST_MODEL.md is exactly what the script produces', () => {
    expect(fs.readFileSync(DOC, 'utf8').replace(/\r\n/g, '\n')).toBe(render());
  });
  it('every feature has a positive measured input size and an assumed output size', () => {
    for (const f of features()) {
      expect(f.inTok).toBeGreaterThan(0);
      expect(f.outTok).toBeGreaterThan(0);
    }
  });
  it('claims nothing about real prices', () => {
    expect(render()).toMatch(/ILLUSTRATIVE/);
    expect(render()).toMatch(/No real provider was called/);
  });
});
