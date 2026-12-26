import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { decodeCandidateCursor, encodeCandidateCursor } = require('../src/modules/matching/candidateCursor');
const { candidateSummaryKey } = require('../src/modules/matching/candidateSummaryKey');
const resumeRepository = require('../src/modules/resumes/resume.repository');
const { encodeCursor } = require('../src/lib/pagination');

const ID = '0123456789abcdef01234567';

describe('candidate list cursor (CAR-3)', () => {
  it('no cursor means the first page', () => {
    expect(decodeCandidateCursor(undefined)).toBeNull();
    expect(decodeCandidateCursor('')).toBeNull();
  });

  it('a cursor in the scored part comes back as it was made', () => {
    const state = { p: 'r', score: 71.5, id: ID, n: 50 };
    expect(decodeCandidateCursor(encodeCandidateCursor(state))).toEqual(state);
  });

  it('a cursor in the unscored part comes back as it was made', () => {
    const state = { p: 'u', cursor: encodeCursor({ createdAt: new Date('2026-01-01'), _id: ID }) };
    expect(decodeCandidateCursor(encodeCandidateCursor(state))).toEqual(state);
  });

  it.each([
    ['not base64 json', '%%%'],
    ['a json that is not a cursor', Buffer.from('{"p":"x"}').toString('base64url')],
    ['a score that is not a number', encodeCandidateCursor({ p: 'r', score: 'high', id: ID, n: 1 })],
    ['an id that is not an object id', encodeCandidateCursor({ p: 'r', score: 1, id: 'abc', n: 1 })],
    ['a negative rank', encodeCandidateCursor({ p: 'r', score: 1, id: ID, n: -1 })],
    ['a fractional rank', encodeCandidateCursor({ p: 'r', score: 1, id: ID, n: 1.5 })],
    ['an unscored cursor that is not one of ours', encodeCandidateCursor({ p: 'u', cursor: 'nonsense' })],
    ['an unscored cursor that is not a string', encodeCandidateCursor({ p: 'u', cursor: 5 })],
  ])('rejects %s with a 400', (_name, raw) => {
    expect(() => decodeCandidateCursor(raw)).toThrow(expect.objectContaining({ statusCode: 400 }));
  });
});

describe('candidate summary key (CAR-1)', () => {
  afterEach(() => vi.restoreAllMocks());
  const application = { resumeId: 'r1', candidateOrgId: 'o1' };

  it('names the job, the resume and the current version', async () => {
    vi.spyOn(resumeRepository, 'findByIdScoped').mockResolvedValue({ currentVersionId: { _id: 'v7' } });
    expect(await candidateSummaryKey('j1', application)).toBe('candidate-summary:j1:r1:v7');
  });

  it('a new version is a new key', async () => {
    const find = vi.spyOn(resumeRepository, 'findByIdScoped');
    find.mockResolvedValueOnce({ currentVersionId: { _id: 'v1' } }).mockResolvedValueOnce({ currentVersionId: { _id: 'v2' } });
    expect(await candidateSummaryKey('j1', application)).not.toBe(await candidateSummaryKey('j1', application));
  });

  it('a resume that is not found still gives a key', async () => {
    vi.spyOn(resumeRepository, 'findByIdScoped').mockResolvedValue(null);
    expect(await candidateSummaryKey('j1', application)).toBe('candidate-summary:j1:r1:no-version');
  });
});
