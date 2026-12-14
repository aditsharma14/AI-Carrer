import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { run, checkLock, checkInstallCommands } = require('../../ops/security/check-supply-chain');

const reg = 'https://registry.npmjs.org/x/-/x-1.0.0.tgz';
const lock = (packages) => ({ lockfileVersion: 3, packages: { '': {}, ...packages } });

describe('supply-chain check (R5)', () => {
  it('passes on this repository: hashes and registry URLs hold, the unhashed count is at its baseline, installs use npm ci', () => {
    expect(run().findings).toEqual([]);
  });
  it('accepts a registry package with a hash', () => {
    expect(checkLock(lock({ 'node_modules/x': { resolved: reg, integrity: 'sha512-a' } }), 'l')).toEqual([]);
  });
  it('flags a missing integrity hash, a non-registry URL, an unpinned git dependency and an old lockfile', () => {
    const f = checkLock({ lockfileVersion: 1, packages: { '': {}, 'node_modules/a': { resolved: reg }, 'node_modules/b': { resolved: 'https://evil.example/b.tgz', integrity: 'x' }, 'node_modules/c': { resolved: 'git+https://github.com/o/c.git#main' } } }, 'l').join('\n');
    expect(f).toMatch(/older than 2/);
    expect(f).toMatch(/a has no integrity/);
    expect(f).toMatch(/b resolves from https:\/\/evil.example/);
    expect(f).toMatch(/c is a git dependency not pinned/);
  });
  it('collects entries with neither a hash nor a URL for the ratchet', () => {
    const u = [];
    checkLock(lock({ 'node_modules/d': {} }), 'l', u);
    expect(u).toEqual(['d']);
  });
  it('accepts a git dependency pinned to a commit', () => {
    expect(checkLock(lock({ 'node_modules/c': { resolved: `git+https://github.com/o/c.git#${'a'.repeat(40)}` } }), 'l')).toEqual([]);
  });
  it('flags `npm install` but not `npm ci` or a global install', () => {
    expect(checkInstallCommands('RUN npm ci --omit=dev\nRUN npm install -g pnpm\n', 'f')).toEqual([]);
    expect(checkInstallCommands('RUN npm install\n', 'f')).toHaveLength(1);
  });
});
