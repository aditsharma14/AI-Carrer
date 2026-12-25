import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { countAny, current } = require('../scripts/any-ratchet');

// master plan item 5: the number of `any` types only goes down. The baseline is lowered by hand (node scripts/any-ratchet.js --write) after some are replaced.
describe('the count of `any` types', () => {
  it('counts the word inside a JSDoc type tag, and nothing in prose or code', () => {
    expect(countAny('/** @param {any} a\n * @param {Record<string, any>} b\n * @returns {Promise<any[]>} */')).toBe(3);
    expect(countAny('// any thing can happen\nconst any = 1;\n * Returns any value.')).toBe(0);
    expect(countAny('const x = /** @type {{ a: any, b: any }} */ (y);')).toBe(2);
  });

  it('never rises above the baseline in any file, and a new file starts at zero', () => {
    const base = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'any-baseline.json'), 'utf8')).files;
    const worse = Object.entries(current()).filter(([file, n]) => n > (base[file] || 0)).map(([file, n]) => `${file}: ${n} (baseline ${base[file] || 0})`);
    expect(worse).toEqual([]);
  });

  it('has none in the code that decides who is signed in, which organization a request is for, and what a role may do', () => {
    const decides = ['src/middleware/auth.middleware.js', 'src/middleware/tenant.middleware.js', 'src/middleware/rbac.middleware.js', 'src/middleware/policy.js', 'src/modules/identity/credentials.js'];
    const found = current();
    expect(decides.filter((file) => found[file])).toEqual([]);
  });
});
