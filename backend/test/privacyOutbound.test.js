import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const stubProvider = require('../src/ai/client/providers/stubProvider');
const { structureResumeDetailed } = require('../src/ai/services/resumeParser.service');
const { scoreResume } = require('../src/ai/services/atsScorer.service');
const { reviewResume } = require('../src/ai/services/resumeReviewer.service');
const { scoreApplications, matchApplicationsToJob } = require('../src/ai/services/jobMatcher.service');
const { explainRanking } = require('../src/ai/services/candidateRanker.service');
const { generateQuestions } = require('../src/ai/services/interviewGenerator.service');
const { analyzeSkillGap } = require('../src/ai/services/skillGapAnalyzer.service');
const { chunkResumeVersion } = require('../src/ai/rag/chunking');
const { runAgent } = require('../src/ai/runtime/runtime');
const { scriptedModel } = require('../src/ai/runtime/scriptedModel');
const { createMemoryStore } = require('../src/ai/runtime/memoryStore');
const hiringAgent = require('../src/ai/agents/hiringAgent');
const resumeRepository = require('../src/modules/resumes/resume.repository');

// Audit round 1, M5: which fields leave the system on every AI call? Each test runs the real code path for one feature, with the
// provider replaced by a spy that records exactly what it was handed (the messages of a completion, the texts of an embedding), and
// asserts what is in it. The table of what leaves is docs/PRIVACY_FLOWS.md; a change that sends more fails here first.
afterEach(() => vi.restoreAllMocks());

// Synthetic: nobody is described by it.
const PII = {
  name: 'Sahil Reddy',
  email: 'sahil.reddy@example.com',
  phone: '+91 98765 43210',
  phoneUs: '(555) 010-0142',
  street: '221B Baker Street',
  postal: 'IL 62704',
  link: 'linkedin.com/in/sahilreddy',
};
const RESUME_TEXT = [
  PII.name,
  `${PII.email} | ${PII.phone} | ${PII.phoneUs}`,
  `${PII.street}, Springfield, ${PII.postal}`,
  PII.link,
  'Backend developer. I build Python services and SQL pipelines.',
  'Experience: Acme, 2016 to 2020, built Python APIs.',
  'Education: B.Tech, State University, 2012',
].join('\n');
const CONTACT = [PII.email, PII.phone, PII.phoneUs, PII.street, PII.postal, PII.link];

/** Everything a provider was handed during `fn`: the messages of every completion and every text embedded. */
async function outbound(fn) {
  const sent = [];
  const complete = stubProvider.complete;
  const embed = stubProvider.embed;
  const embedMany = stubProvider.embedMany;
  vi.spyOn(stubProvider, 'complete').mockImplementation((request, ...rest) => {
    sent.push(JSON.stringify(request.messages));
    return complete(request, ...rest);
  });
  vi.spyOn(stubProvider, 'embed').mockImplementation((text, ...rest) => {
    sent.push(String(text));
    return embed(text, ...rest);
  });
  vi.spyOn(stubProvider, 'embedMany').mockImplementation((texts, ...rest) => {
    sent.push(...texts.map(String));
    return embedMany(texts, ...rest);
  });
  try {
    await fn();
  } finally {
    vi.restoreAllMocks(); // a second call must wrap the real provider, not this spy
  }
  return sent.join('\n');
}
const expectNone = (sent, values) => values.forEach((v) => expect(sent, v).not.toContain(v));

describe('what leaves on each AI call', () => {
  it('resume parsing: no email, link, phone or address; the NAME and the years DO leave (the model reads the whole resume)', async () => {
    const sent = await outbound(() => structureResumeDetailed(RESUME_TEXT));
    expectNone(sent, CONTACT);
    expect(sent).toContain('[EMAIL]');
    expect(sent).toContain('[PHONE]');
    expect(sent).toContain('[ADDRESS]');
    expect(sent).toContain(PII.name); // pinned: parsing sends the name unmasked
    expect(sent).toContain('2012'); // pinned: the education year is what the parser extracts
    expect(sent).toContain('Python');
  });

  it('ATS score explanation: no resume text at all, only the score, the breakdown, the missing keywords and the job description', async () => {
    const structuredData = { summary: `${PII.name}, call ${PII.phone}, ${PII.email}`, skills: ['Python'], experience: [], education: [] };
    const sent = await outbound(() => scoreResume({ structuredData, jobDescription: 'Python and Go backend engineer' }));
    expectNone(sent, [PII.name, ...CONTACT]);
    expect(sent).toContain('Python and Go backend engineer');
  });

  it('resume review: the parsed resume leaves, with email, link, phone and address masked; the name and the years are not part of it', async () => {
    const structuredData = {
      summary: `Backend developer. Reach me at ${PII.email} or ${PII.phone}, ${PII.link}`,
      skills: ['Python'],
      experience: [{ title: 'Dev', company: 'Acme', startDate: '2016', endDate: '2020', description: `Based at ${PII.street}, Springfield, ${PII.postal}.` }],
      education: [{ school: 'State University', degree: 'B.Tech', year: '2012' }],
    };
    const sent = await outbound(() => reviewResume({ structuredData }));
    expectNone(sent, CONTACT);
    expect(sent).toContain('[EMAIL]');
    expect(sent).toContain('Backend developer');
    expect(sent).toContain('State University'); // pinned: school and degree leave
  });

  it('job matching: the embedded resume text has no name, email, phone, address or graduation year; only skills, title and score reach the explanation', async () => {
    const applications = [{ applicationId: 'a1', resumeText: RESUME_TEXT, resumeSkills: ['Python'] }];
    const embedded = await outbound(() => scoreApplications({ jobDescription: 'Python backend', jobSkills: ['Python', 'Go'], applications }));
    expectNone(embedded, [PII.name, ...CONTACT]);
    expect(embedded).toContain('[NAME]');
    expect(embedded).not.toContain('B.Tech, State University, 2012');
    const sent = await outbound(() => matchApplicationsToJob({ jobTitle: 'Backend Engineer', jobDescription: 'Python backend', jobSkills: ['Python', 'Go'], applications }));
    expectNone(sent, [PII.name, ...CONTACT]);
    expect(sent).toContain('Backend Engineer');
  });

  it('ranking explanation: two scores and two skill lists; no person', async () => {
    const sent = await outbound(() => explainRanking({ score: 80, matchedSkills: ['Python'] }, { score: 60, matchedSkills: ['SQL'] }));
    expect(sent).toContain('Python');
    expectNone(sent, [PII.name, ...CONTACT]);
  });

  it('interview questions: the target role, the job description and the type; no resume', async () => {
    const sent = await outbound(() => generateQuestions({ targetRole: 'Backend Engineer', jobDescription: 'Build APIs', type: 'technical' }));
    expect(sent).toContain('Backend Engineer');
    expectNone(sent, [PII.name, ...CONTACT]);
  });

  it('skill gap explanation: the role, the missing and the held skills; no resume text', async () => {
    const sent = await outbound(() => analyzeSkillGap({ resumeSkills: ['Python'], targetRole: 'Backend Engineer' }));
    expect(sent).toContain('Backend Engineer');
    expectNone(sent, [PII.name, ...CONTACT]);
  });

  it('what is embedded and retrieved for a stored resume: chunks with no name, email, phone, address or graduation year', () => {
    const chunks = chunkResumeVersion({ rawText: RESUME_TEXT, structuredData: null }).map((c) => c.text).join('\n');
    expectNone(chunks, [PII.name, ...CONTACT]);
    expect(chunks).not.toContain('2012');
    expect(chunks).toContain('Python');
  });

  it('candidate summary (recruiter): the candidate NAME leaves (the summary is about them); a full resume fetched by the tool leaves with email, link, phone and address masked', async () => {
    vi.spyOn(resumeRepository, 'findByIdScoped').mockResolvedValue({
      currentVersionId: { structuredData: { summary: `Backend developer. ${PII.email}, ${PII.phone}, ${PII.street}, Springfield, ${PII.postal}`, skills: ['Python'] } },
    });
    const ctx = { orgId: 'org-R', userId: 'user-R', role: 'recruiter', bindings: { candidateOrgId: 'org-C', resumeId: 'resume-C' } };
    const model = scriptedModel([{ toolCall: { name: 'getFullResume', args: {} } }, { reply: 'summary' }]);
    await runAgent({
      agent: hiringAgent.agent,
      input: { candidateProfile: { name: PII.name }, matchResult: { score: 70, matchedSkills: ['Python'], gapSkills: [] } },
      ctx,
      options: { complete: model.complete, store: createMemoryStore() },
    });
    const sent = JSON.stringify(model.calls.map((c) => c.messages));
    expect(sent).toContain(PII.name); // pinned
    expectNone(sent, [PII.email, PII.phone, PII.street, PII.postal]);
    expect(sent).toContain('Backend developer');
  });
});
