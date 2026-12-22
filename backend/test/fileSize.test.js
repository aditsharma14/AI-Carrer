import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const { oversized, lineCount, MAX_LINES } = require('../../ops/health/file-size');

describe('file size gate', () => {
  it('no source file in backend/src or ai_service/src is over the limit', () => {
    expect(oversized()).toEqual([]);
  });

  it('reports a file over the limit and ignores one at the limit (checked on a scratch tree)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'size-'));
    fs.mkdirSync(path.join(root, 'backend/src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'backend/src/exact.js'), 'x\n'.repeat(MAX_LINES));
    fs.writeFileSync(path.join(root, 'backend/src/big.js'), 'x\n'.repeat(MAX_LINES + 1));
    expect(oversized(root).map((f) => f.file)).toEqual(['backend/src/big.js']);
    expect(lineCount(path.join(root, 'backend/src/exact.js'))).toBe(MAX_LINES);
  });

  it('does not count a file that Stryker has instrumented in place (the mutation run adds its switch code to the source)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'size-'));
    fs.mkdirSync(path.join(root, 'backend/src'), { recursive: true });
    const instrumented = 'function stryNS_9fa48() { return globalThis.__stryker__; }\n' + 'x = global.__STRYKER_ACTIVE_MUTANT__;\n'.repeat(MAX_LINES + 5);
    fs.writeFileSync(path.join(root, 'backend/src/instrumented.js'), instrumented);
    fs.writeFileSync(path.join(root, 'backend/src/big.js'), 'x\n'.repeat(MAX_LINES + 1));
    expect(oversized(root).map((f) => f.file)).toEqual(['backend/src/big.js']);
  });
});
