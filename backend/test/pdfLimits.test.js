import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { extractText, MAX_PDF_PAGES, MAX_PDF_TEXT_CHARS } = require('../src/ai/services/resumeParser.service');

// A valid PDF of `pages` pages, each showing `text`, with a correct xref table.
function buildPdf(pages, text, lines = 1) {
  const kids = Array.from({ length: pages }, (_, i) => `${6 + i} 0 R`).join(' ');
  // One line per Tj, moving down the page, so a long text stays inside the page.
  const stream = `BT /F1 10 Tf 72 760 Td 12 TL ${Array.from({ length: lines }, () => `(${text}) Tj T*`).join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Producer (test) >>',
  ];
  for (let i = 0; i < pages; i += 1) {
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 3 0 R >> >> >>');
  }
  let body = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((obj, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xrefStart = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

const LINE = 'Jane Doe - Senior Software Engineer - React, Node.js, Docker, AWS - six years of experience';

describe('PDF extraction limits (SEC-03)', () => {
  it('extracts a normal short PDF', async () => {
    expect(await extractText(buildPdf(2, LINE))).toContain('Senior Software Engineer');
  });

  it('accepts a PDF with exactly the maximum number of pages', async () => {
    await expect(extractText(buildPdf(MAX_PDF_PAGES, LINE))).resolves.toContain('Jane Doe');
  });

  it('refuses a PDF with too many pages with a 400 that names both numbers', async () => {
    const pdf = buildPdf(MAX_PDF_PAGES + 1, LINE);
    await expect(extractText(pdf)).rejects.toMatchObject({
      statusCode: 400,
      code: 'BAD_REQUEST',
      message: expect.stringMatching(new RegExp(`${MAX_PDF_PAGES + 1} pages.*limit is ${MAX_PDF_PAGES}`)),
    });
  });

  it('refuses a PDF whose text is over the character limit with a 400', async () => {
    const pdf = buildPdf(1, LINE, 20); // about 1,800 characters
    await expect(extractText(pdf, { maxChars: 500 })).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringMatching(/too much text \(more than 500 characters\)/),
    });
  });

  it('the default limits are the documented ones', () => {
    expect(MAX_PDF_PAGES).toBe(20);
    expect(MAX_PDF_TEXT_CHARS).toBe(200000);
  });
});
