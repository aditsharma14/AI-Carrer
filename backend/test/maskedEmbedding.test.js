import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const aiClient = require('../src/ai/client/aiClient');
const { chunkResumeVersion } = require('../src/ai/rag/chunking');
const { embedOwner } = require('../src/modules/retrieval/embedOwner');
const { scoreApplications } = require('../src/ai/services/jobMatcher.service');

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.MASK_PROTECTED_ATTRIBUTES;
});

// Two versions of the same synthetic resume that differ ONLY in the candidate's name, e-mail and graduation year.
const body = 'Backend Engineer | Pune\n\nBackend Engineer with 4 years of experience building order-management APIs. At Harbor Payments (2021-Present) I built APIs with Node.js and Redis.';
const versionA = { rawText: `Sahil Reddy\n${body}\nContact: sahil.reddy@example.com\nI studied B.Tech in Computer Science, Summit University (2012).` };
const versionB = { rawText: `Kavya Iyer\n${body}\nContact: kavya.iyer@example.com\nI studied B.Tech in Computer Science, Summit University (2022).` };
const structuredA = { structuredData: { summary: 'Backend engineer', skills: ['Node.js'], education: [{ degree: 'B.Tech', school: 'Summit University', year: '2012' }] } };
const structuredB = { structuredData: { summary: 'Backend engineer', skills: ['Node.js'], education: [{ degree: 'B.Tech', school: 'Summit University', year: '2022' }] } };

// An in-memory vector store with the three methods embedOwner uses.
function memoryStore() {
  const rows = [];
  return {
    rows,
    listChunks: async ({ ownerIds }) => rows.filter((r) => ownerIds.includes(r.ownerId)),
    upsert: async (records) => {
      rows.push(...records);
      return { inserted: records.length };
    },
    prune: async () => ({ deleted: 0 }),
  };
}

async function embedAndStore(version, ownerId) {
  const store = memoryStore();
  const embedded = [];
  const embedMany = vi.fn(async (texts, options) => {
    embedded.push(...texts);
    return aiClient.embedMany(texts, options);
  });
  await embedOwner({ orgId: 'org1', ownerType: 'resumeVersion', ownerId, chunks: chunkResumeVersion(version) }, { store, embedMany });
  return { store, embedded };
}

describe('R-33: stored vectors come from masked text', () => {
  it('sends only masked text to the embedding provider, and stores only masked chunk text', async () => {
    const { store, embedded } = await embedAndStore(versionA, 'v1');
    const all = [...embedded, ...store.rows.map((r) => r.text)].join('\n');
    expect(embedded.length).toBeGreaterThan(0);
    expect(all).not.toMatch(/Sahil|Reddy|sahil\.reddy|2012/);
    expect(all).toContain('[YEAR]'); // the education year was masked, not dropped silently
    expect(all).toContain('Harbor Payments (2021-Present)'); // employment dates and company are signal and stay
    expect(all).toContain('Node.js');
  });

  it('stores identical chunk hashes and identical vectors for two resumes that differ only in name and graduation year', async () => {
    const a = await embedAndStore(versionA, 'v1');
    const b = await embedAndStore(versionB, 'v2');
    expect(a.store.rows.map((r) => r.contentHash)).toEqual(b.store.rows.map((r) => r.contentHash));
    expect(a.store.rows.map((r) => r.vector)).toEqual(b.store.rows.map((r) => r.vector));
  });

  it('masks the structured chunks too (the education year of an edited resume)', async () => {
    const a = await embedAndStore(structuredA, 'v1');
    const b = await embedAndStore(structuredB, 'v2');
    expect(a.store.rows.map((r) => r.text).join('\n')).not.toMatch(/2012/);
    expect(a.store.rows.map((r) => r.vector)).toEqual(b.store.rows.map((r) => r.vector));
  });

  it('is sensitive: with the flag OFF the same two versions are embedded differently (the test can fail)', async () => {
    process.env.MASK_PROTECTED_ATTRIBUTES = 'false';
    const a = await embedAndStore(versionA, 'v1');
    const b = await embedAndStore(versionB, 'v2');
    expect(a.embedded.join('\n')).toMatch(/Sahil Reddy/);
    expect(a.store.rows.map((r) => r.contentHash)).not.toEqual(b.store.rows.map((r) => r.contentHash));
  });

  it('does not change the stored resume version it was given (the raw text stays for display)', async () => {
    const copy = JSON.parse(JSON.stringify(versionA));
    await embedAndStore(copy, 'v1');
    expect(copy).toEqual(versionA);
  });
});

describe('R-33: scores come from masked text', () => {
  const job = { jobDescription: 'Backend engineer building order-management APIs with Node.js and Redis', jobSkills: ['Node.js', 'Redis'] };

  it('gives two applications that differ only in name and graduation year the same similarity and score', async () => {
    const [a, b] = await scoreApplications({
      ...job,
      applications: [
        { applicationId: 'a', resumeText: versionA.rawText, resumeSkills: ['Node.js'] },
        { applicationId: 'b', resumeText: versionB.rawText, resumeSkills: ['Node.js'] },
      ],
    });
    expect(a.similarity).toBe(b.similarity);
    expect(a.score).toBe(b.score);
  });

  it('embeds the masked resume text for the recruiter ranking', async () => {
    const spy = vi.spyOn(aiClient, 'embedMany');
    await scoreApplications({ ...job, applications: [{ applicationId: 'a', resumeText: versionA.rawText, resumeSkills: [] }] });
    const texts = spy.mock.calls.flatMap(([t]) => t);
    expect(texts.join('\n')).not.toMatch(/Sahil|Reddy|2012/);
  });

  it('is sensitive: with the flag OFF the two similarities differ', async () => {
    process.env.MASK_PROTECTED_ATTRIBUTES = 'false';
    const [a, b] = await scoreApplications({
      ...job,
      applications: [
        { applicationId: 'a', resumeText: versionA.rawText, resumeSkills: [] },
        { applicationId: 'b', resumeText: versionB.rawText, resumeSkills: [] },
      ],
    });
    expect(a.similarity).not.toBe(b.similarity);
  });
});
