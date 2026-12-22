import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const resumeRepository = require('../src/modules/resumes/resume.repository');
const applicationRepository = require('../src/modules/jobs/application.repository');
const resumeService = require('../src/modules/resumes/resume.service');
const transaction = require('../src/lib/transaction');
const embeddingJobs = require('../src/modules/retrieval/embeddingJobs');
const { updateResumeSchema } = require('../src/modules/resumes/resume.validation');

afterEach(() => vi.restoreAllMocks());

// There is no database in a unit test, so the transaction is replaced by a function
// that hands the callback a fake session. The tests then check the session is passed
// to every write; the real commit/rollback is covered in test/integration.
const SESSION = { fake: 'session' };
beforeEach(() => {
  vi.spyOn(transaction, 'run').mockImplementation((fn) => fn(SESSION));
  vi.spyOn(resumeRepository, 'findVersionIdsByResume').mockResolvedValue([]);
  vi.spyOn(embeddingJobs, 'requestResumeVersionEmbedding').mockResolvedValue();
});

// Repositories are stubbed, so these check the service's own rules: ownership,
// "an edit writes a new version and never changes an old one", and "a resume an
// application points at cannot be deleted". The real database is covered in
// test/integration/resumeEdit.test.js.
const orgId = 'org-1';
const userId = 'user-1';
const resumeId = 'resume-1';

const oldVersion = {
  _id: 'version-1',
  structuredData: { summary: 'old summary', skills: ['go'], experience: [{ title: 'Dev', company: 'Acme', startDate: '2020' }], education: [] },
  security: { suspicious: false, rules: [], redactions: 0, droppedSkills: [] },
};
const ownedResume = (overrides = {}) => ({ _id: resumeId, userId, title: 'My resume', status: 'parsed', currentVersionId: oldVersion, updatedAt: new Date(), ...overrides });

function stubOwned(resume = ownedResume()) {
  vi.spyOn(resumeRepository, 'findByIdScoped').mockResolvedValue(resume);
}

describe('updateResume', () => {
  it('writes a NEW version with the edited fields and keeps the others', async () => {
    stubOwned();
    const createVersion = vi.spyOn(resumeRepository, 'createVersion').mockResolvedValue({ _id: 'version-2', structuredData: {} });
    const setCurrent = vi.spyOn(resumeRepository, 'setCurrentVersion').mockResolvedValue(ownedResume());
    vi.spyOn(resumeRepository, 'updateTitle');

    await resumeService.updateResume(orgId, userId, resumeId, { summary: 'new summary' });

    expect(createVersion).toHaveBeenCalledTimes(1);
    const [calledOrg, calledResume, content] = createVersion.mock.calls[0];
    expect([calledOrg, calledResume]).toEqual([orgId, resumeId]);
    expect(createVersion.mock.calls[0][3]).toEqual({ session: SESSION });
    expect(content.structuredData.summary).toBe('new summary');
    expect(content.structuredData.skills).toEqual(['go']); // untouched fields carry over
    expect(content.structuredData.experience).toHaveLength(1);
    expect(content.rawText).toBeNull();
    expect(setCurrent).toHaveBeenCalledWith(orgId, resumeId, 'version-2', 'parsed', { session: SESSION });
  });

  it('never modifies the previous version object', async () => {
    stubOwned();
    const before = JSON.stringify(oldVersion);
    vi.spyOn(resumeRepository, 'createVersion').mockResolvedValue({ _id: 'version-2', structuredData: {} });
    vi.spyOn(resumeRepository, 'setCurrentVersion').mockResolvedValue(ownedResume());

    await resumeService.updateResume(orgId, userId, resumeId, { skills: ['rust'], summary: 'x' });

    expect(JSON.stringify(oldVersion)).toBe(before);
  });

  it('a title-only edit renames the resume and creates no version', async () => {
    stubOwned();
    const createVersion = vi.spyOn(resumeRepository, 'createVersion');
    const updateTitle = vi.spyOn(resumeRepository, 'updateTitle').mockResolvedValue(ownedResume({ title: 'Renamed' }));

    const shaped = await resumeService.updateResume(orgId, userId, resumeId, { title: 'Renamed' });

    expect(updateTitle).toHaveBeenCalledWith(orgId, resumeId, 'Renamed', { session: SESSION });
    expect(createVersion).not.toHaveBeenCalled();
    expect(shaped.title).toBe('Renamed');
  });

  it("another user's resume is reported as not found (404), not forbidden", async () => {
    stubOwned(ownedResume({ userId: 'someone-else' }));
    const createVersion = vi.spyOn(resumeRepository, 'createVersion');

    await expect(resumeService.updateResume(orgId, userId, resumeId, { title: 'x' })).rejects.toMatchObject({ statusCode: 404 });
    expect(createVersion).not.toHaveBeenCalled();
  });

  it('a missing resume is 404', async () => {
    vi.spyOn(resumeRepository, 'findByIdScoped').mockResolvedValue(null);
    await expect(resumeService.updateResume(orgId, userId, resumeId, { title: 'x' })).rejects.toMatchObject({ statusCode: 404 });
  });

  it('a resume still being parsed cannot be edited (409)', async () => {
    stubOwned(ownedResume({ status: 'processing' }));
    const createVersion = vi.spyOn(resumeRepository, 'createVersion');
    await expect(resumeService.updateResume(orgId, userId, resumeId, { summary: 'x' })).rejects.toMatchObject({ statusCode: 409 });
    expect(createVersion).not.toHaveBeenCalled();
  });
});

describe('deleteResume', () => {
  it('deletes the resume and then its versions when no application points at it', async () => {
    stubOwned();
    vi.spyOn(applicationRepository, 'existsForResume').mockResolvedValue(false);
    const order = [];
    vi.spyOn(resumeRepository, 'deleteResume').mockImplementation(async () => order.push('resume'));
    vi.spyOn(resumeRepository, 'deleteVersionsByResume').mockImplementation(async () => order.push('versions'));

    await resumeService.deleteResume(orgId, userId, resumeId);

    expect(order).toEqual(['resume', 'versions']);
  });

  it('is refused with 409 while an application points at the resume, and deletes nothing', async () => {
    stubOwned();
    vi.spyOn(applicationRepository, 'existsForResume').mockResolvedValue(true);
    const del = vi.spyOn(resumeRepository, 'deleteResume');
    const delVersions = vi.spyOn(resumeRepository, 'deleteVersionsByResume');

    await expect(resumeService.deleteResume(orgId, userId, resumeId)).rejects.toMatchObject({ statusCode: 409 });
    expect(del).not.toHaveBeenCalled();
    expect(delVersions).not.toHaveBeenCalled();
  });

  it("another user's resume is 404 and the application check never runs", async () => {
    stubOwned(ownedResume({ userId: 'someone-else' }));
    const exists = vi.spyOn(applicationRepository, 'existsForResume');
    await expect(resumeService.deleteResume(orgId, userId, resumeId)).rejects.toMatchObject({ statusCode: 404 });
    expect(exists).not.toHaveBeenCalled();
  });
});

describe('updateResumeSchema', () => {
  const parse = (body) => updateResumeSchema.safeParse({ params: { resumeId: '507f1f77bcf86cd799439011' }, body });

  it('accepts any single field', () => {
    expect(parse({ title: 'New' }).success).toBe(true);
    expect(parse({ skills: ['a'] }).success).toBe(true);
  });

  it('rejects an empty update and one that only has unknown fields', () => {
    expect(parse({}).success).toBe(false);
    expect(parse({ role: 'admin' }).success).toBe(false);
  });

  it('does not fill defaults, so an omitted field means "leave it as it is"', () => {
    const result = parse({ title: 'New' });
    expect(result.data.body).toEqual({ title: 'New' });
  });

  it('keeps the same entry rules as creating a resume', () => {
    expect(parse({ experience: [{ title: 'Dev' }] }).success).toBe(false);
    expect(parse({ title: '' }).success).toBe(false);
  });
});
