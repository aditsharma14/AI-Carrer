import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { maskStructuredData, maskResumeVersion, maskResumeText } = require('../src/ai/privacy/maskAttributes');
const { chunkResumeVersion } = require('../src/ai/rag/chunking');

// Audit round 2, M1: the chunks that are embedded, stored and handed to the coach are built from the STRUCTURED resume, and only its
// education years were masked. Contact details and the candidate's name inside the summary, a description, a skill or a school went
// to the embedding provider and into the vector store as written. Everything below goes through the one function all those paths share.
const PRIVATE = ['priya.natarajan@example.org', '+44 7700 900123', '(212) 555-0187', '17 Elm Grove Road', 'linkedin.com/in/priya-natarajan-synth', 'github.com/priyanat', 'Priya Natarajan'];
const resume = () => ({
  rawText: null,
  structuredData: {
    summary: 'Priya Natarajan, data engineer. Write to priya.natarajan@example.org or call +44 7700 900123. I live at 17 Elm Grove Road, Leeds.',
    skills: ['Python', 'SQL', 'contact: priya.natarajan@example.org', 'S3'],
    experience: [
      { title: 'Senior Data Engineer', company: 'Northwind Analytics', startDate: '2020-02', endDate: '2024-06', description: 'Built ETL in Python. Reference: Priya Natarajan, (212) 555-0187, https://www.linkedin.com/in/priya-natarajan-synth' },
      { title: 'Data Engineer', company: 'Reddy Foods', startDate: '2017-07', endDate: '2020-01', description: 'Profile: github.com/priyanat. Cut the nightly load from 6 h to 90 min.' },
    ],
    education: [{ school: 'University of Leeds', degree: 'BSc Computer Science (class of 2016)', year: '2016' }],
  },
});
const everything = (value) => JSON.stringify(value);

describe('M1: every free-text structured field is masked in one place', () => {
  it('maskStructuredData removes the contact details and the name from every field, given the account name', () => {
    const out = everything(maskStructuredData(resume().structuredData, { enabled: true, names: ['Priya Natarajan'] }));
    for (const secret of PRIVATE) expect(out, secret).not.toContain(secret);
  });
  it('chunkResumeVersion, which feeds the embedding provider, the vector store and the coach, carries none of it', () => {
    const chunks = chunkResumeVersion(resume(), { names: ['Priya Natarajan'] });
    const out = everything(chunks);
    for (const secret of PRIVATE) expect(out, secret).not.toContain(secret);
  });
  it('maskResumeVersion masks the structured text with the name found at the top of the raw text', () => {
    const version = { ...resume(), rawText: 'Priya Natarajan\nData engineer\nWrite to priya.natarajan@example.org' };
    const out = everything(maskResumeVersion(version, { enabled: true }).structuredData);
    expect(out).not.toContain('Priya Natarajan');
    expect(out).not.toContain('priya.natarajan@example.org');
  });
  it('a name on its own first line of a multi-line summary is found without being told', () => {
    const out = maskStructuredData({ summary: 'Priya Natarajan\nData engineer in Leeds' }, { enabled: true }).summary;
    expect(out).toBe('[NAME]\nData engineer in Leeds');
  });
  it('masking can be switched off, and then nothing changes', () => {
    const data = resume().structuredData;
    expect(maskStructuredData(data, { enabled: false, names: ['Priya Natarajan'] })).toEqual(data);
  });
  it('is idempotent and never changes its input', () => {
    const data = resume().structuredData;
    const before = JSON.stringify(data);
    const once = maskStructuredData(data, { enabled: true, names: ['Priya Natarajan'] });
    expect(JSON.stringify(data)).toBe(before);
    expect(maskStructuredData(once, { enabled: true, names: ['Priya Natarajan'] })).toEqual(once);
  });
});

describe('M1: what must NOT be masked', () => {
  const masked = () => maskStructuredData(resume().structuredData, { enabled: true, names: ['Priya Natarajan'] });
  it('keeps skills, job titles and employers, including one that shares a surname with the person', () => {
    const out = masked();
    expect(out.skills.slice(0, 2)).toEqual(['Python', 'SQL']);
    expect(out.skills[3]).toBe('S3');
    expect(out.experience.map((e) => [e.title, e.company])).toEqual([['Senior Data Engineer', 'Northwind Analytics'], ['Data Engineer', 'Reddy Foods']]);
    expect(out.education[0].school).toBe('University of Leeds');
  });
  it('keeps employment dates, numbers and the sentences around what was masked', () => {
    const out = masked();
    expect(out.experience.map((e) => [e.startDate, e.endDate])).toEqual([['2020-02', '2024-06'], ['2017-07', '2020-01']]);
    expect(out.experience[1].description).toContain('Cut the nightly load from 6 h to 90 min.');
    expect(out.experience[0].description).toContain('Built ETL in Python.');
  });
  it('does not mask a first name alone, nor a skill or title that is a word in a name list', () => {
    const out = maskStructuredData({ summary: 'Priya builds pipelines; Priya Natarajan is the author.', skills: ['Java', 'Swift'], experience: [{ title: 'Chef', company: 'Acme', description: '' }] }, { enabled: true, names: ['Priya Natarajan'] });
    expect(out.summary).toBe('Priya builds pipelines; [NAME] is the author.');
    expect(out.skills).toEqual(['Java', 'Swift']);
    expect(out.experience[0].title).toBe('Chef');
  });
  it('does not mask a single-line summary because it looks like a name', () => {
    expect(maskStructuredData({ summary: 'Seasoned Recruiter' }, { enabled: true }).summary).toBe('Seasoned Recruiter');
  });
  it('maskResumeText still masks a text with the names it is given', () => {
    expect(maskResumeText('Dear team, Priya Natarajan here.', { enabled: true, names: ['Priya Natarajan'] })).toBe('Dear team, [NAME] here.');
  });
  // Closing pass, item 3: a phone number in a skill, a title, a school or a degree, and the account's name in a degree, went to the provider.
  describe('phone numbers and the account name in the name-a-thing fields (closing pass)', () => {
    const data = () => ({
      skills: ['Python', 'call +44 7700 900123', 'ISO 27001', 'S3'],
      experience: [{ title: 'Engineer, mobile 9876543210', company: 'Reddy Foods 9876543210', startDate: '2020-02', endDate: '2024-06', description: '' }],
      education: [{ school: 'Leeds University (212) 555-0187', degree: 'BSc Priya Natarajan (class of 2016)', year: '2016' }],
    });
    it('masks phone numbers in skills, titles, schools and degrees, and the name in a degree', () => {
      const out = maskStructuredData(data(), { enabled: true, names: ['Priya Natarajan'] });
      expect(out.skills).toEqual(['Python', 'call [PHONE]', 'ISO 27001', 'S3']);
      expect(out.experience[0].title).toBe('Engineer, mobile [PHONE]');
      expect(out.education[0].school).toBe('Leeds University [PHONE]');
      expect(out.education[0].degree).not.toContain('Priya');
      expect(out.education[0].degree).toContain('[NAME]');
    });
    it('leaves the employer unchanged', () => {
      expect(maskStructuredData(data(), { enabled: true }).experience[0].company).toBe('Reddy Foods 9876543210');
    });
    it('leaves real skills, titles and degrees unchanged', () => {
      const real = { skills: ['Python 3.11', 'ISO 27001', 'Kubernetes 1.28', 'PostgreSQL 16'], experience: [{ title: 'Senior Engineer 2', company: 'Acme' }], education: [{ school: 'MIT', degree: 'BSc Computer Science', year: '2016' }] };
      const out = maskStructuredData(real, { enabled: true, names: ['Priya Natarajan'] });
      expect(out.skills).toEqual(real.skills);
      expect(out.experience[0].title).toBe('Senior Engineer 2');
      expect(out.education[0].degree).toBe('BSc Computer Science');
    });
  });
});
