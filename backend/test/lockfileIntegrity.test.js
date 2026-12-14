import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Every installed entry in the backend lockfile carries a registry URL and an integrity hash, so `npm ci` verifies the bytes.
// If a lockfile edit drops a hash, run `node scripts/fix-lockfile-integrity.js backend/package-lock.json` (fills only those two fields).
const lock = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package-lock.json'), 'utf8'));

describe('backend/package-lock.json integrity', () => {
  const entries = Object.entries(lock.packages).filter(([k, v]) => k && !v.link && !v.inBundle && !v.bundled);

  it('has no entry without an integrity hash', () => {
    expect(entries.filter(([, v]) => !v.integrity).map(([k]) => k)).toEqual([]);
  });

  it('has no entry without a registry URL', () => {
    expect(entries.filter(([, v]) => !v.resolved).map(([k]) => k)).toEqual([]);
  });
});
