import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const matchingService = require('../src/modules/matching/matching.service');
const matchingRepository = require('../src/modules/matching/matching.repository');
const userRepository = require('../src/modules/identity/user.repository');
const applicationRepository = require('../src/modules/jobs/application.repository');

describe('API-06: a deleted candidate does not crash the candidate list', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists a placeholder name and keeps the rest of the row', async () => {
    vi.spyOn(matchingRepository, 'listByJob').mockResolvedValue([
      { candidateUserId: 'u1', score: 90, matchedSkills: ['react', 'node'] },
      { candidateUserId: 'u2', score: 70, matchedSkills: ['sql'] },
    ]);
    vi.spyOn(applicationRepository, 'listAllByJob').mockResolvedValue([]);
    vi.spyOn(userRepository, 'findById').mockImplementation(async (id) => (id === 'u1' ? { name: 'Ada' } : null));

    const rows = await matchingService.listCandidates('org1', 'job1');

    expect(rows.map((r) => r.name)).toEqual(['Ada', 'Former candidate']);
    expect(rows[1]).toMatchObject({ id: 'u2', score: 70, rank: 2 });
  });
});
