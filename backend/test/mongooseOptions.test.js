import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Audit round 2, m10: `new: true` on findOneAndUpdate is deprecated in Mongoose and warns on every call; the lease code uses it on every
// transition, and a future major would change what it returns. `returnDocument: 'after'` is the same thing, spelled the supported way.
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));

describe('Mongoose update options', () => {
  it('no source file asks for the updated document with the deprecated `new` option', () => {
    const offenders = walk(path.join(__dirname, '..', 'src')).filter((file) => /\bnew:\s*true\b/.test(fs.readFileSync(file, 'utf8')));
    expect(offenders.map((f) => path.relative(path.join(__dirname, '..'), f))).toEqual([]);
  });
});
