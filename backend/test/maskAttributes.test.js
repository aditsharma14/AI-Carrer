import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { maskResumeText, maskStructuredData, maskResumeVersion, isMaskingEnabled } = require('../src/ai/privacy/maskAttributes');

const mask = (text) => maskResumeText(text, { enabled: true });

// Expected strings are written by hand from the rules (R-33), not copied from the output.
describe('R-33: masking the candidate name', () => {
  const cases = [
    ['a first and last name', 'Sahil Reddy\nSoftware Engineer | Pune', '[NAME]\nSoftware Engineer | Pune'],
    ['an upper-case name', 'SAHIL REDDY\nSoftware Engineer', '[NAME]\nSoftware Engineer'],
    ['initials', 'S. R. Reddy\nData Analyst', '[NAME]\nData Analyst'],
    ['a name with one initial', 'Sahil R.\nData Analyst', '[NAME]\nData Analyst'],
    ['a labelled name', 'Name: Sahil Reddy\nData Analyst', 'Name: [NAME]\nData Analyst'],
    ['a name before contact details', 'Sahil Reddy | sahil.reddy@example.com | Pune', '[NAME] | [EMAIL] | Pune'],
    ['a hyphenated and apostrophe name', "Mary-Anne O'Neil\nQA Engineer", '[NAME]\nQA Engineer'],
    ['a name with a particle', 'Ludwig van Beethoven\nComposer', '[NAME]\nComposer'],
    ['a non-ASCII name', 'José García\nChef', '[NAME]\nChef'],
    ['leading blank lines', '\n\nSahil Reddy\nChef', '\n\n[NAME]\nChef'],
    ['the name repeated later as a full phrase', 'Sahil Reddy\nChef\nReferences: available from SAHIL REDDY.', '[NAME]\nChef\nReferences: available from [NAME].'],
    ['a profile link', 'Sahil Reddy\nsee https://www.linkedin.com/in/sahil-reddy-123 and github.com/sreddy', '[NAME]\nsee [URL] and [URL]'],
  ];
  it.each(cases)('masks %s', (_label, input, expected) => {
    expect(mask(input)).toBe(expected);
  });

  const untouched = [
    ['a job title first line', 'Software Engineer\nBuilt APIs'],
    ['a skill first line', 'Java Developer\nBuilt APIs'],
    ['a first line of skills', 'Node.js Express\nBuilt APIs'],
    ['an organisation first line', 'Northwind Labs\nBuilt APIs'],
    ['a company-style first line', 'Reddy Foods\nBuilt APIs'],
    ['a job-title first line with "mba" inside a word', 'Brand Ambassador\nBuilt APIs'],
    ['a document title', 'Curriculum Vitae\nBuilt APIs'],
    ['a single word', 'Resume\nBuilt APIs'],
    ['a skills list', 'Skills: Java, Go, Swift, Rust, Python'],
    ['a company named like a surname', 'Reddy Foods\nSous Chef at Reddy Foods (2019-2021)'],
    ['a lower-case sentence', 'built apis for the team\nand more'],
  ];
  it.each(untouched)('leaves %s alone', (_label, input) => {
    expect(mask(input)).toBe(input);
  });

  it('keeps a company whose name contains the surname, when the full name is not repeated', () => {
    expect(mask('Aarav Patel\nEngineer\nPatel Industries (2019-2021)')).toBe('[NAME]\nEngineer\nPatel Industries (2019-2021)');
  });

  it('does not mask a skill that looks like a name word', () => {
    expect(mask('Aarav Patel\nSkills: Java, Swift, Go\nBuilt with Java and Swift')).toBe('[NAME]\nSkills: Java, Swift, Go\nBuilt with Java and Swift');
  });
});

describe('R-33: masking the graduation year', () => {
  const cases = [
    ['a year in parentheses', 'B.Tech in CS, Summit University (2014)', 'B.Tech in CS, Summit University ([YEAR])'],
    ['a range', 'B.Tech, Summit University, 2010 - 2014', 'B.Tech, Summit University, [YEAR] - [YEAR]'],
    ['an en-dash range', 'B.Tech, Summit University 2010–2014', 'B.Tech, Summit University [YEAR]–[YEAR]'],
    ['class of', 'Class of 2014, Eastgate University', 'Class of [YEAR], Eastgate University'],
    ['a month and year', 'Graduated May 2014 from Eastgate University', 'Graduated [YEAR] from Eastgate University'],
    ['a numeric month', 'MBA, Summit University, 06/2014', 'MBA, Summit University, [YEAR]'],
    ['a short year', "Batch of '14, Summit University", 'Batch of [YEAR], Summit University'],
    ['an expected year', 'BCA, Summit University, expected 2026', 'BCA, Summit University, expected [YEAR]'],
    ['an education section with dates on their own line', 'EDUCATION\nBCA\n2008-2011\n\nSKILLS\nJava 2019', 'EDUCATION\nBCA\n[YEAR]-[YEAR]\n\nSKILLS\nJava 2019'],
    ['a year on a compact education line', 'EDUCATION: MCA, Eastgate University (2018)', 'EDUCATION: MCA, Eastgate University ([YEAR])'],
  ];
  it.each(cases)('masks %s', (_label, input, expected) => {
    expect(mask(input)).toBe(expected);
  });

  const untouched = [
    ['employment dates', 'Backend Engineer - Harbor Payments (2021-2023)'],
    ['employment dates ending in Present', 'Engineer - Harbor Payments (2021-Present)'],
    ['a job title that contains "mba" inside a word', 'Brand Ambassador - Acme (2019-2021)\nSous Chef - Acme (2021-2023)'],
    ['a word that contains "bsc" inside', 'Built a subscription service (2021)'],
    ['a high-school teacher job', 'High School Teacher - Finch Health (2021-2023)'],
    ['a year in a project', 'Shipped the v2 migration in 2022 with Java'],
  ];
  it.each(untouched)('leaves %s alone', (_label, input) => {
    expect(mask(input)).toBe(input);
  });

  it('masks the degree clause but keeps the job dates on the same line', () => {
    expect(mask('Teacher - Finch (2021-2023). M.Tech, Summit University (2024).')).toBe('Teacher - Finch (2021-2023). M.Tech, Summit University ([YEAR]).');
  });

  it('masks the years in structured education entries without changing the input', () => {
    const data = { skills: ['Java'], education: [{ school: 'Summit University', degree: 'BCA (2014)', year: '2014' }], experience: [{ startDate: '2019', endDate: '2021' }] };
    const out = maskStructuredData(data, { enabled: true });
    expect(out.education).toEqual([{ school: 'Summit University', degree: 'BCA ([YEAR])', year: '[YEAR]' }]);
    expect(out.experience).toEqual([{ startDate: '2019', endDate: '2021' }]);
    expect(out.skills).toEqual(['Java']);
    expect(data.education[0].year).toBe('2014');
  });
});

describe('masking is a pure, idempotent, switchable step', () => {
  const sample = 'Sahil Reddy | sahil@example.com\nBackend Engineer - Harbor Payments (2021-2023)\nEDUCATION: BCA, Summit University (2020)';
  it('is idempotent', () => {
    expect(mask(mask(sample))).toBe(mask(sample));
  });
  it('is off when the flag is off, and on by default', () => {
    expect(maskResumeText(sample, { enabled: false })).toBe(sample);
    expect(isMaskingEnabled({})).toBe(true);
    for (const off of ['false', '0', 'off', 'FALSE']) expect(isMaskingEnabled({ MASK_PROTECTED_ATTRIBUTES: off })).toBe(false);
    expect(isMaskingEnabled({ MASK_PROTECTED_ATTRIBUTES: 'true' })).toBe(true);
  });
  it('is ON in the test environment (no override set)', () => {
    expect(isMaskingEnabled()).toBe(true);
    expect(maskResumeText(sample)).toBe(mask(sample));
  });
  it('passes non-strings and empty text through', () => {
    expect(mask('')).toBe('');
    expect(mask(null)).toBe(null);
    expect(mask(undefined)).toBe(undefined);
  });
  it('masks a version copy and leaves the stored raw text alone', () => {
    const version = { rawText: sample, structuredData: { education: [{ year: '2020' }] } };
    const masked = maskResumeVersion(version, { enabled: true });
    expect(masked.rawText).not.toContain('Sahil');
    expect(masked.structuredData.education[0].year).toBe('[YEAR]');
    expect(version.rawText).toBe(sample);
    expect(version.structuredData.education[0].year).toBe('2020');
  });
});

describe('every synthetic resume', () => {
  const resumes = require('../eval/data/resumes.json');
  it('loses its header name and its graduation year, and keeps its employment dates', () => {
    for (const r of resumes) {
      const out = mask(r.text);
      const first = r.text.split('\n')[0];
      expect(out.startsWith('[NAME]'), r.id).toBe(true);
      expect(out.includes(first), r.id).toBe(false);
      expect(out).toContain('[YEAR]');
      if (/\((?:19|20)\d\d-(?:19|20|Present)/.test(r.text)) expect(out, r.id).toMatch(/\((?:19|20)\d\d-(?:19|20\d\d|Present)\)/);
    }
  });
});
