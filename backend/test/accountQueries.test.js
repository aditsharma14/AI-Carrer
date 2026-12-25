import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const require = createRequire(import.meta.url);
const userRepository = require('../src/modules/identity/user.repository');
const { OWNED } = require('../src/modules/identity/accountData.inventory');

// These two guard the failure CI showed on 2026-12-06 (15 integration tests, 500s and MissingSchemaError) that no unit test
// could see because both need a query to be built, not run.
describe('account queries that Mongoose 9 can refuse before they reach the database', () => {
  it('builds the pipeline-style password update without throwing (updatePipeline must be set)', () => {
    let query;
    expect(() => {
      query = userRepository.setPasswordAndConfirmMailbox('64b0000000000000000000a1', 0, '$2a$12$abc');
    }).not.toThrow();
    expect(Array.isArray(query.getUpdate())).toBe(true);
    expect(query.getUpdate()[0].$set.passwordHash).toEqual({ $literal: '$2a$12$abc' }); // a bcrypt hash starts with $
  });

  it('registers every model it deletes from by name, with nothing else loaded', () => {
    const names = [...new Set(OWNED.map(([model]) => model))];
    const script = `require('./src/modules/identity/accountData.service'); const m=require('mongoose'); const miss=${JSON.stringify(names)}.filter(n=>!m.modelNames().includes(n)); console.log(JSON.stringify(miss));`;
    const out = spawnSync(process.execPath, ['-e', script], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' });
    expect(out.stderr).toBe('');
    expect(JSON.parse(out.stdout.trim().split('\n').pop())).toEqual([]);
  });
});
