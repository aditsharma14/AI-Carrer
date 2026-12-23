import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');
const { extractText, MAX_DOCX_XML_BYTES, MAX_DOCX_ENTRIES } = require('../src/ai/services/resumeParser.service');

// Builds a .docx-shaped zip whose word/document.xml is `xmlBytes` of one repeated
// character, which compresses ~1000:1 (the shape of a decompression bomb).
async function docxWith(xmlBytes, extraEntries = 0) {
  const zip = new JSZip();
  const xml = xmlBytes < 1024 ? 'a'.repeat(xmlBytes) : Buffer.alloc(xmlBytes, 'a');
  zip.file('word/document.xml', xml, { compression: 'DEFLATE', compressionOptions: { level: 9 } });
  for (let i = 0; i < extraEntries; i += 1) zip.file(`extra/${i}.txt`, 'x');
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('DOCX extraction limits (SEC-03)', () => {
  it('extracts the text of a normal document', async () => {
    const zip = new JSZip();
    zip.file('word/document.xml', '<w:document><w:p><w:t>Senior engineer</w:t></w:p><w:p><w:t>Built APIs</w:t></w:p></w:document>');
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    expect(await extractText(buffer)).toBe('Senior engineer\nBuilt APIs'); // a paragraph is a line (audit round 2, M2); it was one flattened line before
  });

  it('accepts a large but legitimate document just under the limit', async () => {
    const text = await extractText(await docxWith(MAX_DOCX_XML_BYTES - 1024));
    expect(text.length).toBeGreaterThan(MAX_DOCX_XML_BYTES - 2048);
  });

  it('rejects a decompression bomb quickly, with a 400, without inflating it whole', async () => {
    const bomb = await docxWith(80 * 1024 * 1024); // 80 MB of XML in a ~80 KB file
    expect(bomb.length).toBeLessThan(5 * 1024 * 1024); // it passes the 5 MB upload limit
    const started = Date.now();

    await expect(extractText(bomb)).rejects.toMatchObject({ statusCode: 400, code: 'BAD_REQUEST' });

    // Abandoned at the 10 MB limit, not after inflating all 80 MB.
    expect(Date.now() - started).toBeLessThan(5000);
    // The test's own timeout covers building the 80 MB archive too, which is slow when 16 workers share the CPU; the 5 s assertion above is unchanged.
  }, 30000);

  it('rejects an archive with an absurd number of entries', async () => {
    await expect(extractText(await docxWith(100, MAX_DOCX_ENTRIES + 10))).rejects.toMatchObject({ statusCode: 400 });
  });

  it('still rejects a zip that is not a .docx', async () => {
    const zip = new JSZip();
    zip.file('notes.txt', 'hello');
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });

    await expect(extractText(buffer)).rejects.toMatchObject({ statusCode: 400, message: expect.stringMatching(/Unsupported/) });
  });

  it('gives up after the time limit instead of holding the job', async () => {
    const buffer = await docxWith(MAX_DOCX_XML_BYTES - 1024);

    await expect(extractText(buffer, { timeoutMs: 1 })).rejects.toMatchObject({ statusCode: 400 });
  });
});
