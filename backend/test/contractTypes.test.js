import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { generate, OUT, typeOf } = require('../scripts/gen-contract-types');

describe('JSDoc types generated from the AI contracts (R-16)', () => {
  it('the committed types.js is exactly what the generator produces from the schemas', () => {
    // Stryker (mutation run, in place) prepends '// @ts-nocheck' to every source file; that line is not part of the generated text.
    expect(fs.readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n').replace(/^\/\/ @ts-nocheck\n/, '')).toBe(generate());
  });
  it('every contract schema has a typedef', () => {
    const dir = path.dirname(OUT);
    const text = fs.readFileSync(OUT, 'utf8');
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.schema.json'))) {
      const id = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).$id;
      const name = id.split(/[.\-_]/).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('');
      expect(text, f).toContain(`} ${name} `);
    }
  });
  it('converts the schema keywords the contracts use', () => {
    expect(typeOf({ type: 'object', required: ['a'], properties: { a: { type: 'string' }, b: { type: ['integer', 'null'] }, c: { enum: ['x', 'y'] }, d: { type: 'array', items: { type: 'boolean' } } } }, {}))
      .toBe('{ a: string; b?: number | null; c?: "x" | "y"; d?: Array<boolean> }');
  });
});
