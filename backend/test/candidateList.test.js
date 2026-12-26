import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const matchingService = require('../src/modules/matching/matching.service');
const matchingRepository = require('../src/modules/matching/matching.repository');
const userRepository = require('../src/modules/identity/user.repository');
const applicationRepository = require('../src/modules/jobs/application.repository');
const jobRepository = require('../src/modules/jobs/job.repository');

describe('API-06: a deleted candidate does not crash the candidate list', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists a placeholder name and keeps the rest of the row', async () => {
    vi.spyOn(jobRepository, 'findByIdScoped').mockResolvedValue({ _id: 'job1' }); // the job exists in this org (a job that does not is a 404: isolation.test.js)
    vi.spyOn(matchingRepository, 'pageByScore').mockResolvedValue([
      { candidateUserId: 'u1', applicationId: 'a1', score: 90, matchedSkills: ['react', 'node'] },
      { candidateUserId: 'u2', applicationId: 'a2', score: 70, matchedSkills: ['sql'] },
    ]);
    vi.spyOn(matchingRepository, 'scoredApplicationIds').mockResolvedValue(['a1', 'a2']);
    vi.spyOn(matchingRepository, 'rankingStamp').mockResolvedValue('2.1.3');
    vi.spyOn(applicationRepository, 'countUnscored').mockResolvedValue(0);
    vi.spyOn(applicationRepository, 'pageUnscored').mockResolvedValue({ items: [], nextCursor: null });
    vi.spyOn(applicationRepository, 'statusesOf').mockResolvedValue(new Map());
    vi.spyOn(userRepository, 'findNamesByIds').mockResolvedValue([{ _id: 'u1', name: 'Ada' }]); // u2's account is gone

    const { items: rows } = await matchingService.listCandidates('org1', 'job1');

    expect(rows.map((r) => r.name)).toEqual(['Ada', 'Former candidate']);
    expect(rows[1]).toMatchObject({ id: 'u2', score: 70, rank: 2 });
  });
});
