import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { listCandidates } = require('../src/modules/matching/candidateList.service');
const { encodeCandidateCursor } = require('../src/modules/matching/candidateCursor');
const matchingRepository = require('../src/modules/matching/matching.repository');
const userRepository = require('../src/modules/identity/user.repository');
const applicationRepository = require('../src/modules/jobs/application.repository');
const jobRepository = require('../src/modules/jobs/job.repository');
const auditService = require('../src/modules/audit/audit.service');

const ID = '0123456789abcdef01234567';
const scoredRow = (n) => ({ _id: `00000000000000000000000${n}`, candidateUserId: `u${n}`, applicationId: `a${n}`, score: 100 - n, matchedSkills: ['x'] });

describe('the candidate list: paging details that the database tests cannot reach one by one', () => {
  let unscored;
  let unrankedTotal;
  beforeEach(() => {
    unscored = [{ _id: 'x1', candidateUserId: 'u9', status: 'applied' }];
    unrankedTotal = 1;
    vi.spyOn(jobRepository, 'findByIdScoped').mockResolvedValue({ _id: 'job1' });
    vi.spyOn(auditService, 'record').mockResolvedValue(undefined);
    vi.spyOn(matchingRepository, 'rankingStamp').mockResolvedValue('3.100.250');
    vi.spyOn(matchingRepository, 'scoredApplicationIds').mockResolvedValue(['a1', 'a2', 'a3']);
    vi.spyOn(applicationRepository, 'countUnscored').mockImplementation(async () => unrankedTotal);
    vi.spyOn(applicationRepository, 'pageUnscored').mockImplementation(async () => ({ items: unscored, nextCursor: null }));
    vi.spyOn(applicationRepository, 'statusesOf').mockResolvedValue(new Map());
    vi.spyOn(userRepository, 'findNamesByIds').mockResolvedValue([]);
  });
  afterEach(() => vi.restoreAllMocks());

  it('when the ranked rows end exactly at the end of a page, the next page starts the unscored part (it used to be lost)', async () => {
    vi.spyOn(matchingRepository, 'pageByScore').mockResolvedValue([scoredRow(1), scoredRow(2)]); // limit 2: exactly full, nothing after
    const first = await listCandidates(ID, ID, ID, { limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();
    const second = await listCandidates(ID, ID, ID, { cursor: first.nextCursor, limit: 2 });
    expect(second.items.map((r) => r.ranked)).toEqual([false]);
    expect(second.nextCursor).toBeNull();
  });

  it('when the ranked rows end exactly at the end of a page and nobody is unscored, that page is the last', async () => {
    unrankedTotal = 0;
    vi.spyOn(matchingRepository, 'pageByScore').mockResolvedValue([scoredRow(1), scoredRow(2)]);
    expect((await listCandidates(ID, ID, ID, { limit: 2 })).nextCursor).toBeNull();
  });

  it('a later page against a different ranking is refused with RANKING_CHANGED, and one against the same ranking goes on', async () => {
    vi.spyOn(matchingRepository, 'pageByScore').mockResolvedValue([scoredRow(3)]);
    const state = { p: 'r', score: 98, id: ID, n: 2 };
    await expect(listCandidates(ID, ID, ID, { cursor: encodeCandidateCursor({ ...state, v: '3.100.999' }) })).rejects.toMatchObject({ statusCode: 409, code: 'RANKING_CHANGED' });
    const same = await listCandidates(ID, ID, ID, { cursor: encodeCandidateCursor({ ...state, v: '3.100.250' }) });
    expect(same.items[0]).toMatchObject({ rank: 3, ranked: true });
    // a cursor from before the stamp existed carries none, and is read as it always was
    expect((await listCandidates(ID, ID, ID, { cursor: encodeCandidateCursor(state) })).items[0].rank).toBe(3);
  });

  it('every page says how many applicants are not ranked in all, and the first page is audited once, the others not', async () => {
    unrankedTotal = 15;
    vi.spyOn(matchingRepository, 'pageByScore').mockResolvedValue([scoredRow(1)]);
    const first = await listCandidates(ID, ID, ID, { limit: 5 });
    expect(first.unrankedTotal).toBe(15);
    expect(auditService.record).toHaveBeenCalledTimes(1);
    await listCandidates(ID, ID, ID, { cursor: encodeCandidateCursor({ p: 'r', score: 90, id: ID, n: 1, v: '3.100.250' }), limit: 5 });
    expect(auditService.record).toHaveBeenCalledTimes(1);
  });

  it('a job that is not this organization\'s is a 404', async () => {
    jobRepository.findByIdScoped.mockResolvedValue(null);
    await expect(listCandidates(ID, ID, ID)).rejects.toMatchObject({ statusCode: 404 });
  });
});
