import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resumeTextForMatching } = require('../src/modules/matching/resumeText');
const matchingService = require('../src/modules/matching/matching.service');
const jobRepository = require('../src/modules/jobs/job.repository');
const resumeRepository = require('../src/modules/resumes/resume.repository');
const userRepository = require('../src/modules/identity/user.repository');
const vectorStore = require('../src/modules/retrieval/vectorStore.instance');
const embeddingJobs = require('../src/modules/retrieval/embeddingJobs');
const aiClient = require('../src/ai/client/aiClient');
const { cacheConnection } = require('../src/config/redis');

afterEach(() => vi.restoreAllMocks());

const handBuilt = {
  rawText: null,
  structuredData: {
    summary: 'Frontend engineer',
    skills: ['react', 'node.js'],
    experience: [{ title: 'Engineer', company: 'Acme', description: 'Built dashboards' }],
    education: [{ degree: 'BSc', school: 'MIT' }],
  },
};

describe('resumeTextForMatching', () => {
  it('uses the file text when there is one', () => {
    expect(resumeTextForMatching({ rawText: 'the file text', structuredData: handBuilt.structuredData })).toBe('the file text');
  });

  it('builds text from the structured data when there is no file text (hand-built or edited resume)', () => {
    const text = resumeTextForMatching(handBuilt);
    expect(text).toContain('Frontend engineer');
    expect(text).toContain('Skills: react, node.js');
    expect(text).toContain('Engineer at Acme. Built dashboards');
    expect(text).toContain('BSc, MIT');
  });

  it('never returns null: an empty or missing version is an empty string', () => {
    expect(resumeTextForMatching({ rawText: null, structuredData: {} })).toBe('');
    expect(resumeTextForMatching({ rawText: null })).toBe('');
    expect(resumeTextForMatching(null)).toBe('');
    expect(resumeTextForMatching(undefined)).toBe('');
  });
});

describe('a seeker with a hand-built resume can see a job match (it used to be a 500)', () => {
  it('getSeekerMatch scores a version with no file text, without any embedding call', async () => {
    vi.spyOn(jobRepository, 'findOpenByIdAnyOrg').mockResolvedValue({ _id: 'j1', orgId: 'org9', createdBy: 'u9', title: 'React dev', description: 'react', requirements: { skills: ['react'] } });
    vi.spyOn(resumeRepository, 'listByOrgUser').mockResolvedValue({ items: [{ _id: 'r1' }] });
    vi.spyOn(resumeRepository, 'findByIdScoped').mockResolvedValue({ currentVersionId: { _id: 'v1', ...handBuilt } });
    vi.spyOn(userRepository, 'findNamesByIds').mockResolvedValue([]); // the account name that masking also looks for
    // No stored vectors yet: the score is keyword-only, and the missing embeddings are requested.
    vi.spyOn(vectorStore, 'listChunks').mockResolvedValue([]);
    vi.spyOn(embeddingJobs, 'requestResumeVersionEmbedding').mockResolvedValue();
    vi.spyOn(embeddingJobs, 'requestJobEmbedding').mockResolvedValue();
    vi.spyOn(cacheConnection, 'get').mockResolvedValue(null);
    vi.spyOn(cacheConnection, 'set').mockResolvedValue('OK');
    const embed = vi.spyOn(aiClient, 'embed');
    const embedMany = vi.spyOn(aiClient, 'embedMany');

    const result = await matchingService.getSeekerMatch('org1', 'user1', 'j1');

    expect(result).toMatchObject({ matchScore: 100, scoreMethod: 'keyword', matchedSkills: ['react'], gapSkills: [] });
    expect(embed).not.toHaveBeenCalled();
    expect(embedMany).not.toHaveBeenCalled();
  });
});
