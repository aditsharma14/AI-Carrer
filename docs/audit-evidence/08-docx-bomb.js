// Audit evidence script. Run from the repository root:  node docs/audit-evidence/08-docx-bomb.js
// Read-only: it never modifies the repository. Needs Node 20+ and `npm install` in backend/ (and frontend/ for 04).
const REPO = require('node:path').resolve(__dirname, '../..').split(require('node:path').sep).join('/');
// A tiny .docx whose word/document.xml expands to 150 MB. The app's extraction code:
//   const zip = await JSZip.loadAsync(buffer); await zip.file('word/document.xml').async('string')
const path = require('path');
const JSZip = require(path.join((REPO + '/backend'), 'node_modules/jszip'));

(async () => {
  const big = Buffer.alloc(150 * 1024 * 1024, 'a'); // 150 MB of one repeated byte
  const bomb = new JSZip();
  bomb.file('word/document.xml', big, { compression: 'DEFLATE', compressionOptions: { level: 9 } });
  const upload = await bomb.generateAsync({ type: 'nodebuffer' });
  console.log(`file the user uploads: ${(upload.length / 1024).toFixed(0)} KB (limit is 5120 KB)`);

  // 1. The application's own extraction (bounded since milestone M1.3, SEC-03).
  process.env.MONGODB_URI = 'mongodb://x';
  process.env.JWT_ACCESS_SECRET = 'a';
  process.env.JWT_REFRESH_SECRET = 'b';
  process.env.LOG_LEVEL = 'error';
  const { extractText } = require(path.join(REPO + '/backend', 'src/ai/services/resumeParser.service'));
  if (typeof extractText === 'function') {
    const appBefore = process.memoryUsage().rss;
    const appStart = Date.now();
    const outcome = await extractText(upload).then(
      (text) => `NOT rejected (${text.length} chars)`,
      (err) => `rejected with ${err.statusCode}: ${err.message}`
    );
    console.log(`app extractText: ${outcome} in ${Date.now() - appStart} ms; RSS grew by ${((process.memoryUsage().rss - appBefore) / 1048576).toFixed(0)} MB`);
  }

  // 2. The previous behaviour, kept as a baseline: inflate the whole entry.
  const before = process.memoryUsage().rss;
  const t = Date.now();
  const zip = await JSZip.loadAsync(upload);
  const xml = await zip.file('word/document.xml').async('string');
  const cleaned = xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  console.log(`extracted ${(xml.length / 1048576).toFixed(0)} MB of text in ${Date.now() - t} ms; process RSS grew by ${((process.memoryUsage().rss - before) / 1048576).toFixed(0)} MB (result ${cleaned.length} chars)`);
  process.exit(0);
})();
