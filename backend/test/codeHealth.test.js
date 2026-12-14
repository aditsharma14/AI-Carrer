import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { cycles, COMPLEXITY_CAP } = require('../../ops/health/code-health');

describe('code health ratchet', () => {
  it('finds a require cycle and ignores a chain', () => {
    const edges = new Map([['/a.js', new Set(['/b.js'])], ['/b.js', new Set(['/c.js'])], ['/c.js', new Set(['/a.js'])], ['/d.js', new Set(['/a.js'])]]);
    const found = cycles(edges);
    expect(found).toHaveLength(1);
    expect(found[0]).toHaveLength(3);
    expect(cycles(new Map([['/x.js', new Set(['/y.js'])], ['/y.js', new Set()]]))).toEqual([]);
  });
  it('the committed baseline exists with all four numbers and a sane complexity cap', () => {
    const b = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../ops/health/baseline.json'), 'utf8'));
    for (const k of ['circular', 'unusedFiles', 'complexFunctions', 'duplicateBlocks']) expect(typeof b[k]).toBe('number');
    expect(COMPLEXITY_CAP).toBeLessThanOrEqual(20);
  });
});
