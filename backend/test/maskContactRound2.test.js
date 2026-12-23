import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { maskResumeText, maskForProvider } = require('../src/ai/privacy/maskAttributes');
const cases = require('./fixtures/maskingRound2Cases.json');

// Audit round 2, M2: half of the phone numbers and addresses in the auditor's probe survived. Bare 10-digit Indian mobiles, national
// numbers written with spaces, digits of other scripts, streets in the middle of a sentence and more street words are masked now.
// The negative cases are as important: years, date ranges, salaries, ids, scores and version numbers must come out unchanged.
describe('M2: phone and address masking, round 2', () => {
  it.each(cases.masked)('masks: $input', ({ input, output }) => {
    expect(maskResumeText(input, { enabled: true })).toBe(output);
    expect(maskForProvider(input, { enabled: true })).toBe(output);
  });
  it.each(cases.untouched)('leaves alone: $input', ({ input }) => {
    expect(maskResumeText(input, { enabled: true })).toBe(input);
    expect(maskForProvider(input, { enabled: true })).toBe(input);
  });
  it('is idempotent on every masked case', () => {
    for (const { input } of cases.masked) {
      const once = maskResumeText(input, { enabled: true });
      expect(maskResumeText(once, { enabled: true })).toBe(once);
    }
  });
  it('does not fail on empty words and runs of spaces inside a long sentence', () => {
    expect(() => maskForProvider('I  live  at   5  Grove  and  more  words  in  a   sentence  here', { enabled: true })).not.toThrow();
  });
});

describe('M2: the line breaks of an uploaded document are kept', () => {
  it('a DOCX paragraph break stays a line break, so an address is its own line', async () => {
    const JSZip = require('jszip');
    const { extractText } = require('../src/ai/services/resumeParser.service');
    const zip = new JSZip();
    zip.file('word/document.xml', '<w:document><w:p><w:t>Priya Natarajan</w:t></w:p><w:p><w:t>Tel: 07911 123456</w:t></w:p><w:p><w:t>17</w:t><w:r><w:br/></w:r><w:t>Elm Grove Road, Leeds</w:t></w:p></w:document>');
    const text = await extractText(await zip.generateAsync({ type: 'nodebuffer' }));
    expect(text).toBe('Priya Natarajan\nTel: 07911 123456\n17\nElm Grove Road, Leeds');
  });
  it('the masker then sees the address line: the house number is not swallowed by the phone number before it', () => {
    const masked = maskResumeText('Tel: 07911 123456\n17 Elm Grove Road, Leeds', { enabled: true });
    expect(masked).toBe('Tel: [PHONE]\n[ADDRESS], Leeds');
  });
});

describe('M2: the line breaks of an uploaded PDF are kept', () => {
  it('a PDF text with several lines keeps them', async () => {
    const { extractText } = require('../src/ai/services/resumeParser.service');
    const content = 'BT /F1 12 Tf 72 700 Td (Jane Doe) Tj 0 -20 Td (17 Elm Grove Road Leeds) Tj 0 -20 Td (Senior Software Engineer building data platforms for retail) Tj ET';
    const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
    let pdf = '%PDF-1.4\n';
    const offsets = [];
    objects.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    const text = await extractText(Buffer.from(pdf));
    expect(text.split('\n').length).toBeGreaterThan(1);
    expect(text).toContain('Jane Doe\n17 Elm Grove Road Leeds');
  });
});
