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

  it("the start of the unscored part has no cursor of its own, and a stamp that is not text is refused", () => {
    expect(decodeCandidateCursor(encodeCandidateCursor({ p: "u", v: "1.2.3" }))).toEqual({ p: "u", v: "1.2.3" });
    expect(() => decodeCandidateCursor(encodeCandidateCursor({ p: "u", v: 5 }))).toThrow(expect.objectContaining({ statusCode: 400 }));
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
  const prompt = { matchResult: { score: 80, matchedSkills: ['node'], gapSkills: ['go'] }, name: 'Ada' };
  const keyOf = (over = {}) => candidateSummaryKey('j1', application, { ...prompt, ...over });

  it('names the job, the resume and the current version', async () => {
    vi.spyOn(resumeRepository, 'findByIdScoped').mockResolvedValue({ currentVersionId: { _id: 'v7' } });
    expect(await keyOf()).toMatch(/^candidate-summary:j1:r1:v7:[0-9a-f]{16}$/);
  });

  it('a new version is a new key', async () => {
    const find = vi.spyOn(resumeRepository, 'findByIdScoped');
    find.mockResolvedValueOnce({ currentVersionId: { _id: 'v1' } }).mockResolvedValueOnce({ currentVersionId: { _id: 'v2' } });
    expect(await keyOf()).not.toBe(await keyOf());
  });

  it('a resume that is not found still gives a key', async () => {
    vi.spyOn(resumeRepository, 'findByIdScoped').mockResolvedValue(null);
    expect(await keyOf()).toMatch(/^candidate-summary:j1:r1:no-version:/);
  });

  it.each([
    ["a new score", { matchResult: { score: 81, matchedSkills: ["node"], gapSkills: ["go"] } }],
    ["a different matched skill", { matchResult: { score: 80, matchedSkills: ["node", "sql"], gapSkills: ["go"] } }],
    ["a different gap", { matchResult: { score: 80, matchedSkills: ["node"], gapSkills: [] } }],
    ["a new name", { name: "Ada Lovelace" }],
  ])("%s is a new key (the prompt uses it)", async (_name, over) => {
    vi.spyOn(resumeRepository, "findByIdScoped").mockResolvedValue({ currentVersionId: { _id: "v7" } });
    expect(await keyOf(over)).not.toBe(await keyOf());
  });

  it("the same prompt is the same key, wherever it is asked (the click and the pre-warm)", async () => {
    vi.spyOn(resumeRepository, "findByIdScoped").mockResolvedValue({ currentVersionId: { _id: "v7" } });
    expect(await keyOf()).toBe(await keyOf());
  });
});
