import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const sourceRoot = path.resolve(import.meta.dirname, '../src');

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(file);
    return /\.(?:c|m)?js$/.test(entry.name) ? [file] : [];
  });
}

describe('production AI call sites', () => {
  it('do not pass inline mock callbacks', () => {
    const offenders = sourceFiles(sourceRoot)
      .filter((file) => /\bmock\s*:/.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(sourceRoot, file));

    expect(offenders).toEqual([]);
  });
});
