import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const { oversized, lineCount, MAX_LINES } = require('../../ops/health/file-size');

describe('file size gate', () => {
  it('no source file in backend/src or ai_service/src is over the limit', () => {
    // one string, so a failure (also inside the Stryker log, which truncates arrays and objects) names every file and its length
    const offenders = oversized().map((f) => `${f.file} has ${f.lines} lines`);
    if (offenders.length) throw new Error(`files over ${MAX_LINES} lines: ${offenders.join('; ')}`); // not expect(): its diff is cut at 40 characters in the Stryker log
  });

  it('reports a file over the limit and ignores one at the limit (checked on a scratch tree)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'size-'));
    fs.mkdirSync(path.join(root, 'backend/src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'backend/src/exact.js'), 'x\n'.repeat(MAX_LINES));
    fs.writeFileSync(path.join(root, 'backend/src/big.js'), 'x\n'.repeat(MAX_LINES + 1));
    expect(oversized(root).map((f) => f.file)).toEqual(['backend/src/big.js']);
    expect(lineCount(path.join(root, 'backend/src/exact.js'))).toBe(MAX_LINES);
  });
});
