const JSZip = require('jszip');
const { PDFParse } = require('pdf-parse');
const aiClient = require('../client/aiClient');
const buildResumeParserPrompt = require('../prompts/resumeParser.v2');
const ApiError = require('../../lib/ApiError');
const { redactInjection } = require('../security/injectionGuard');
const { groundSkills } = require('../security/grounding');
const logger = require('../../config/logger');

const PDF_MAGIC = Buffer.from('%PDF');
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]); // .docx files are zip archives

// Magic-byte sniffing, not trusting the declared mimetype/extension — see
// docs/ARCHITECTURE.md §11.4. A renamed file proves nothing about its
// actual content; the first few bytes do.
function detectFileType(buffer) {
  if (buffer.subarray(0, 4).equals(PDF_MAGIC)) return 'pdf';
  if (buffer.subarray(0, 4).equals(ZIP_MAGIC)) return 'docx';
  return 'unknown';
}

// Limits on a .docx upload (SEC-03). The upload itself is capped at 5 MB, but a
// zip stores data compressed: a ~150 KB file can inflate to 150 MB of XML and
// exhaust a worker's memory. A real resume's word/document.xml is a few hundred
// KB; 10 MB leaves generous headroom (long, heavily formatted documents) while
// bounding the work and the memory per file.
const MAX_DOCX_XML_BYTES = 10 * 1024 * 1024;
const MAX_DOCX_ENTRIES = 2000;
// The whole extraction (either format) must finish within this, so one hostile or
// pathological file cannot hold a worker slot indefinitely.
const PARSE_TIMEOUT_MS = 30_000;

const TOO_LARGE_MESSAGE = 'This document is too large or complex to process. Please upload a smaller file.';

// Reads one zip entry as text, counting bytes AS IT INFLATES and stopping at the
// limit. Checking a size declared in the zip header is not enough: the header is
// attacker-controlled. Streaming means a bomb is abandoned after at most
// `maxBytes` of output instead of being inflated whole into memory.
function readZipEntryLimited(entry, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const stream = entry.nodeStream();

    stream.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        stream.destroy(); // stops the inflater: later chunks are refused and it pauses
        reject(ApiError.badRequest(TOO_LARGE_MESSAGE));
        return;
      }
      chunks.push(chunk);
    });
    stream.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks).toString('utf8'));
      }
    });
    stream.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

// Real extraction: unzip the .docx, read its document XML, strip tags.
async function extractTextFromDocx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  // Loading only reads the archive's directory, so this bound is cheap to apply.
  if (Object.keys(zip.files).length > MAX_DOCX_ENTRIES) throw ApiError.badRequest(TOO_LARGE_MESSAGE);

  const documentFile = zip.file('word/document.xml');
  // Any zip passes the magic-byte check; only a real .docx has this entry.
  if (!documentFile) throw ApiError.badRequest('Unsupported file type — please upload a PDF or DOCX file');
  const documentXml = await readZipEntryLimited(documentFile, MAX_DOCX_XML_BYTES);
  return documentXml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

// Below this many characters, a PDF almost certainly has no text layer
// (a scanned image). OCR is not implemented yet, so tell the user plainly
// instead of handing the model an empty resume to hallucinate from.
const MIN_PDF_TEXT_CHARS = 50;

// Limits on a PDF (SEC-05). A 5 MB PDF can still hold thousands of pages, or a few pages of
// dense text, and every page costs CPU in a parser that cannot be interrupted. A resume is
// one to a handful of pages; these leave generous room and refuse the rest with a 400 that
// says why, instead of letting one file occupy a worker or flood the model with text.
const MAX_PDF_PAGES = 20;
const MAX_PDF_TEXT_CHARS = 200_000;

async function extractTextFromPdf(buffer, { maxPages = MAX_PDF_PAGES, maxChars = MAX_PDF_TEXT_CHARS } = {}) {
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    // The page count comes from the document's own page tree, before any page is read.
    const { total } = await parser.getInfo();
    if (total > maxPages) {
      throw ApiError.badRequest(`This PDF has ${total} pages; the limit is ${maxPages}. Please upload a shorter document.`);
    }
    const { text } = await parser.getText({ first: maxPages });
    const cleaned = (text || '').replace(/\s+/g, ' ').trim();
    if (cleaned.length > maxChars) {
      throw ApiError.badRequest(`This PDF contains too much text (more than ${maxChars.toLocaleString('en-US')} characters). Please upload a shorter document.`);
    }
    if (cleaned.length < MIN_PDF_TEXT_CHARS) {
      logger.warn('resumeParser: PDF has little or no text layer (likely scanned)', { chars: cleaned.length });
      throw ApiError.badRequest(
        'This PDF looks like a scanned image with no selectable text. Please upload a text-based PDF or a DOCX file.'
      );
    }
    return cleaned;
  } finally {
    await parser.destroy().catch(() => {});
  }
}

// Bounds how long the caller waits. It cannot interrupt CPU-bound work already
// running in a PDF parser, but it frees the job instead of holding it forever;
// the DOCX path stops itself at the byte limit above.
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(ApiError.badRequest(TOO_LARGE_MESSAGE)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function extractText(buffer, { timeoutMs = PARSE_TIMEOUT_MS, ...pdfLimits } = {}) {
  const fileType = detectFileType(buffer);
  if (fileType === 'docx') return withTimeout(extractTextFromDocx(buffer), timeoutMs);
  if (fileType === 'pdf') return withTimeout(extractTextFromPdf(buffer, pdfLimits), timeoutMs);
  throw ApiError.badRequest('Unsupported file type — please upload a PDF or DOCX file');
}

// Stub-mode fallback: a lightweight keyword-based "structuring" used only
// while AI_PROVIDER=stub, so the full parse -> structure -> save pipeline is
// demonstrable end-to-end without a real model. A real provider call (via
// the prompt above) replaces this entirely once AI_PROVIDER is switched.
const KNOWN_SKILLS = [
  'javascript', 'typescript', 'react', 'node.js', 'node', 'express', 'mongodb', 'sql', 'python',
  'java', 'aws', 'docker', 'kubernetes', 'graphql', 'css', 'html', 'redux', 'next.js', 'vue',
  'angular', 'c++', 'c#', 'go', 'rust', 'figma', 'project management', 'leadership',
];

function heuristicStructure(rawText) {
  const lower = rawText.toLowerCase();
  return {
    summary: rawText.slice(0, 280).trim(),
    skills: KNOWN_SKILLS.filter((skill) => lower.includes(skill)),
    experience: [],
    education: [],
  };
}

// Text -> structured resume, with the injection defenses applied:
//   1. redactInjection removes sentences that read as instructions to an AI,
//      BEFORE the model sees the text
//   2. the prompt (resumeParser.v2) tells the model what attacks look like
//   3. groundSkills drops any returned skill the text does not support
// Returns what the product stores plus a `security` report for flagging.
//
// Split out from parseResume so the evaluation suite (backend/eval) can measure
// extraction quality on plain text without building PDF or DOCX files.
async function structureResumeDetailed(rawText) {
  const guarded = redactInjection(rawText);

  const data = await aiClient.complete({
    promptVersion: 'resumeParser.v2',
    messages: buildResumeParserPrompt(guarded.text),
    mock: () => heuristicStructure(guarded.text),
  });

  const { kept, dropped } = groundSkills(data.skills, guarded.text);
  const security = {
    suspicious: guarded.suspicious,
    rules: guarded.rules,
    redactions: guarded.redactions,
    droppedSkills: dropped,
  };

  if (security.suspicious || dropped.length > 0) {
    logger.warn('resumeParser: defenses acted on this resume', {
      rules: security.rules,
      redactions: security.redactions,
      droppedSkillCount: dropped.length,
    });
  }

  return { structuredData: { ...data, skills: kept }, security };
}

async function structureResume(rawText) {
  return (await structureResumeDetailed(rawText)).structuredData;
}

async function parseResume({ fileBuffer }) {
  const rawText = await extractText(fileBuffer);
  const { structuredData, security } = await structureResumeDetailed(rawText);
  return { rawText, structuredData, security };
}

module.exports = { parseResume, structureResume, structureResumeDetailed, extractText, MAX_DOCX_XML_BYTES, MAX_DOCX_ENTRIES, MAX_PDF_PAGES, MAX_PDF_TEXT_CHARS };
