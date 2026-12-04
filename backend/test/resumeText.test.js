import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resumeTextForMatching } = require('../src/modules/matching/resumeText');
const matchingService = require('../src/modules/matching/matching.service');
const jobRepository = require('../src/modules/jobs/job.repository');
const resumeRepository = require('../src/modules/resumes/resume.repository');
const jobMatcherService = require('../src/ai/services/jobMatcher.service');
const aiCache = require('../src/ai/cache/aiCache');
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
  it('getSeekerMatch passes text, not null, to the matcher', async () => {
    vi.spyOn(jobRepository, 'findOpenByIdAnyOrg').mockResolvedValue({ _id: 'j1', title: 'React dev', description: 'react', requirements: { skills: ['react'] } });
    vi.spyOn(resumeRepository, 'listByOrgUser').mockResolvedValue({ items: [{ _id: 'r1' }] });
    vi.spyOn(resumeRepository, 'findByIdScoped').mockResolvedValue({ currentVersionId: { _id: 'v1', ...handBuilt } });
    vi.spyOn(aiCache, 'withCache');
    vi.spyOn(cacheConnection, 'get').mockResolvedValue(null);
    vi.spyOn(cacheConnection, 'set').mockResolvedValue('OK');
    const match = vi.spyOn(jobMatcherService, 'matchResumeToJob').mockResolvedValue({ score: 80, matchedSkills: ['react'], gapSkills: [] });

    const result = await matchingService.getSeekerMatch('org1', 'user1', 'j1');

    expect(result.matchScore).toBe(80);
    const { resumeText } = match.mock.calls[0][0];
    expect(typeof resumeText).toBe('string');
    expect(resumeText).toContain('Skills: react, node.js');
  });
});
