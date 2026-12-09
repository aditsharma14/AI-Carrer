import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { runAgentEval } = require('../eval/suites/agents');

describe('agent eval harness (task 3)', () => {
  it('every scripted task passes, in every category', async () => {
    const r = await runAgentEval();
    expect(r.rows.filter((x) => !x.pass)).toEqual([]);
    expect(Object.keys(r.categories).sort()).toEqual(['approval gating', 'budget', 'injection', 'replay determinism', 'termination', 'tool choice']);
    expect(r.tasks).toBeGreaterThanOrEqual(14);
  });
});
