import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { smoke } = require('../../scripts/smoke-deployment');

// The smoke script a person runs against a real deployment, run here against the real app: every step passes and the account is gone at the end.
describe('the deployment smoke script', () => {
  let harness;
  beforeAll(async () => {
    harness = await startHarness();
  });
  afterAll(async () => harness.stop());

  it('signs up, signs in, refreshes, deletes the account, and leaves no user behind', async () => {
    await harness.reset();
    const result = await smoke({ apiUrl: harness.baseUrl });
    expect(result.steps.filter((s) => !s.ok)).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.leftBehind).toBeNull();
    expect(await harness.mongoose.connection.collection('users').countDocuments({ email: /@example\.test$/ })).toBe(0);
  });

  it('fails, and says which step, when the server is not the app', async () => {
    const result = await smoke({ apiUrl: 'http://127.0.0.1:9', fetchFn: async () => { throw new Error('connection refused'); } });
    expect(result.ok).toBe(false);
    expect(result.steps[0]).toMatchObject({ name: 'sign up', ok: false });
    expect(result.steps).toHaveLength(1);
  });
});
