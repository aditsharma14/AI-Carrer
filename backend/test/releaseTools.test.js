import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { changelog, groupOf } = require('../../ops/release/changelog');
const { plan, format } = require('../../ops/release/rollback');

// A throwaway repository: two releases, the second adds a migration with a down() and another without one.
let dir;
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' }).trim();
const write = (rel, text) => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const commit = (subject) => { git('add', '-A'); git('commit', '-q', '-m', subject); };

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-tools-'));
  git('init', '-q');
  write('backend/src/migrations/versions/0001_first.js', 'module.exports = { async up() {}, async down() {} };\n');
  commit('feat: first thing');
  git('tag', 'v1.0.0');
  write('backend/src/migrations/versions/0002_second.js', 'module.exports = { async up() {}, async down() {} };\n');
  commit('feat(api): second thing');
  write('a.txt', 'x');
  commit('fix: a bug');
  write('d.txt', 'w');
  commit('docs: a note');
  write('b.txt', 'y');
  commit('Revert "feat: something"');
  write('c.txt', 'z');
  commit('tidy up without a prefix');
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('changelog (R6)', () => {
  it('groups commits since the previous tag by prefix, with reverts and unprefixed commits visible', () => {
    const text = changelog({ to: 'HEAD', version: 'v1.1.0', cwd: dir });
    expect(text).toContain('## v1.1.0');
    expect(text).toContain('Changes since v1.0.0: 5 commits.');
    expect(text).toMatch(/### Features\n\n- second thing \([0-9a-f]{7}\)/);
    expect(text).toMatch(/### Fixes\n\n- a bug/);
    expect(text).toMatch(/### Reverts\n\n- Revert "feat: something"/);
    expect(text).toMatch(/### Documentation\n\n- a note/);
    expect(text).toMatch(/### Other\n\n- tidy up without a prefix/);
    expect(text).not.toContain('first thing'); // it is in the previous release
  });
  it('without a tag it covers everything', () => {
    expect(changelog({ from: null, to: 'HEAD', cwd: dir })).toContain('Changes since the first commit: 6 commits.');
  });
  it('classifies subjects', () => {
    expect(groupOf('feat!: breaking')).toBe('feat');
    expect(groupOf('wip stuff')).toBe('other');
  });
});

describe('rollback plan (R6)', () => {
  it('names the migrations added since the target, newest first, and the one command that reverts them', () => {
    const p = plan({ target: 'v1.0.0', cwd: dir, owner: 'acme' });
    expect(p.migrationsToRevert).toEqual(['0002_second']);
    expect(p.migrateCommand).toBe('npm run migrate -- down --steps 1');
    expect(p.redeploy).toEqual(['ghcr.io/acme/ai-career-api:1.0.0', 'ghcr.io/acme/ai-career-web:1.0.0']);
    expect(format(p)).toContain('npm run migrate -- down --steps 1');
  });
  it('says there is nothing to revert when the target already has every migration', () => {
    const p = plan({ target: 'HEAD', cwd: dir });
    expect(p.migrateCommand).toBeNull();
    expect(format(p)).toContain('nothing to revert');
  });
  it('refuses a migration with no down() and an unknown tag', () => {
    write('backend/src/migrations/versions/0003_one_way.js', 'module.exports = { async up() {} };\n');
    commit('feat: one way');
    const p = plan({ target: 'v1.0.0', cwd: dir });
    expect(p.notReversible).toEqual(['0003_one_way']);
    expect(format(p)).toContain('BLOCKED');
    expect(() => plan({ target: 'v9.9.9', cwd: dir })).toThrow(/unknown tag/);
  });
});

describe('release workflow (R6)', () => {
  const text = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/release.yml'), 'utf8');
  const job = (name) => {
    const lines = text.split(/\r?\n/);
    const start = lines.findIndex((l) => l === `  ${name}:`);
    if (start < 0) return '';
    const end = lines.findIndex((l, i) => i > start && /^ {2}[a-z-]+:$/.test(l));
    return lines.slice(start, end < 0 ? undefined : end).join('\n');
  };
  it('publishes only after verify, and writes the release only after publish', () => {
    expect(job('publish')).toMatch(/needs: \[verify\]/);
    expect(job('notes')).toMatch(/needs: \[publish\]/);
  });
  it('verify requires a green CI run for the commit, boots the stack, and runs the migration round trip', () => {
    const v = job('verify');
    expect(v).toContain('gh run list --workflow CI --commit');
    expect(v).toContain('docker compose up -d --build');
    expect(v).toContain('migration-rollback-check.js');
  });
});
