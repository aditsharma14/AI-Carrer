const JSZip = require('jszip');
const { PDFParse } = require('pdf-parse');
const aiClient = require('../client/aiClient');
const buildResumeParserPrompt = require('../prompts/resumeParser.v2');
const ApiError = require('../../lib/ApiError');
const { redactInjection } = require('../security/injectionGuard');
const { maskForProvider } = require('../privacy/maskAttributes');
const { groundSkills } = require('../security/grounding');
const logger = require('../../config/logger');
const env = require('../../config/env');
const { getSchema } = require('../schemas');
const { serviceChain, buildResumeRequest } = require('../client/llmWire');
const { AiProviderError } = require('../client/providers/errors');

const PDF_MAGIC = Buffer.from('%PDF');
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]); // .docx files are zip archives

// Magic-byte sniffing, not trusting the declared mimetype/extension — see
// docs/ARCHITECTURE.md §11.4. A renamed file proves nothing about its
// actual content; the first few bytes do.
/**
 * @param {{ subarray: (arg0: number, arg1: number) => { (): any; new (): any; equals: { (arg0: Buffer<ArrayBuffer>): any; new (): any; }; }; }} buffer
 */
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
/**
 * @param {JSZip.JSZipObject} entry
 * @param {number} maxBytes
 */
function readZipEntryLimited(entry, maxBytes) {
  return new Promise((resolve, reject) => {
    /**
     * @type {any[] | readonly Uint8Array<ArrayBufferLike>[]}
     */
    const chunks = [];
    let total = 0;
    let settled = false;
    const stream = entry.nodeStream();

    stream.on('data', (/** @type {any} */ chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        /** @type {any} */ (stream).destroy(); // stops the inflater: later chunks are refused and it pauses
        reject(ApiError.badRequest(TOO_LARGE_MESSAGE));
        return;
      }
      /** @type {any} */ (chunks).push(chunk);
    });
    stream.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks).toString('utf8'));
      }
    });
    stream.on('error', (/** @type {any} */ err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

// Real extraction: unzip the .docx, read its document XML, strip tags.
/**
 * @param {string | ArrayBuffer | number[] | Uint8Array<ArrayBufferLike> | Blob | NodeJS.ReadableStream | Promise<string | ArrayBuffer | number[] | Uint8Array<ArrayBufferLike> | Blob | NodeJS.ReadableStream>} buffer
 */
async function extractTextFromDocx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  // Loading only reads the archive's directory, so this bound is cheap to apply.
  if (Object.keys(zip.files).length > MAX_DOCX_ENTRIES) throw ApiError.badRequest(TOO_LARGE_MESSAGE);

  const documentFile = zip.file('word/document.xml');
  // Any zip passes the magic-byte check; only a real .docx has this entry.
  if (!documentFile) throw ApiError.badRequest('Unsupported file type — please upload a PDF or DOCX file');
  const documentXml = await readZipEntryLimited(documentFile, MAX_DOCX_XML_BYTES);
  return documentText(documentXml);
}

// A paragraph or a line break in the document is a line break in the text; everything else collapses to single spaces. The masking
// of street addresses reads line by line, and a resume's address sits on a line of its own (audit round 2, M2: one flattened line
// let a phone number swallow the house number and left the street in the text).
/**
 * @param {string} documentXml
 */
function documentText(documentXml) {
  return documentXml
    .replace(/<\/w:p>|<w:br\b[^>]*>|<w:cr\b[^>]*>/g, '\n')
    .replace(/<[^>]+>/g, ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '')
    .join('\n');
}

// Below this many characters, a PDF almost certainly has no text layer
// (a scanned image). OCR is not implemented yet, so tell the user plainly
// instead of handing the model an empty resume to hallucinate from.
const MIN_PDF_TEXT_CHARS = 50;

// Limits on a PDF (SEC-03). A 5 MB PDF can still hold thousands of pages, or a few pages of
// dense text, and every page costs CPU in a parser that cannot be interrupted. A resume is
// one to a handful of pages; these leave generous room and refuse the rest with a 400 that
// says why, instead of letting one file occupy a worker or flood the model with text.
const MAX_PDF_PAGES = 20;
const MAX_PDF_TEXT_CHARS = 200_000;

/**
 * @param {any} buffer
 */
async function extractTextFromPdf(buffer, { maxPages = MAX_PDF_PAGES, maxChars = MAX_PDF_TEXT_CHARS } = {}) {
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    // The page count comes from the document's own page tree, before any page is read.
    const { total } = await parser.getInfo();
    if (total > maxPages) {
      throw ApiError.badRequest(`This PDF has ${total} pages; the limit is ${maxPages}. Please upload a shorter document.`);
    }
    const { text } = await parser.getText({ first: maxPages });
    const cleaned = (text || '').split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter((line) => line !== '').join('\n'); // lines are kept (see documentText)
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
/**
 * @param {Promise<any>} promise
 * @param {number | undefined} ms
 */
function withTimeout(promise, ms) {
  /**
   * @type {string | number | NodeJS.Timeout | undefined}
   */
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(ApiError.badRequest(TOO_LARGE_MESSAGE)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * @param {any} buffer
 */
async function extractText(buffer, { timeoutMs = PARSE_TIMEOUT_MS, ...pdfLimits } = {}) {
  const fileType = detectFileType(buffer);
  if (fileType === 'docx') return withTimeout(extractTextFromDocx(buffer), timeoutMs);
  if (fileType === 'pdf') return withTimeout(extractTextFromPdf(buffer, pdfLimits), timeoutMs);
  throw ApiError.badRequest('Unsupported file type — please upload a PDF or DOCX file');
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
//
// `prompt` selects the prompt for an offline A/B (backend/scripts/prompt-ab.js); the product always
// uses the default, the current version.
/**
 * @param {any} unmasked
 * @param {{ prompt?: any }} param1
 */
async function structureResumeDetailed(unmasked, { prompt } = {}) {
  // Parsing needs no email, link, phone number or address (its schema has none), so none of them leave. The NAME and the YEARS do: the model
  // reads the whole text to extract experience and education, so this path sends the name unmasked (docs/PRIVACY_FLOWS.md). What is stored is
  // the extracted text, not this copy.
  const rawText = maskForProvider(unmasked);
  // AI_SERVICE_PARSE: the whole pipeline (redaction, prompt, provider chain, grounding) runs in the Python service, for the current prompt
  // only (an A/B run with another prompt stays here). What it cannot serve is finished below, skipping the providers it already asked.
  let prior;
  if (!prompt && env.aiService.flags.parse) {
    const attempt = await structureViaService(rawText);
    if (attempt.served) return attempt.value;
    prior = attempt.prior;
  }
  return structureLocally(rawText, prompt || { version: 'resumeParser.v2', build: buildResumeParserPrompt }, prior);
}

// Returns { served: true, value } or { served: false, prior } (what the service already spent, for the per-request attempt cap).
/**
 * @param {any} rawText
 */
async function structureViaService(rawText) {
  const real = serviceChain(aiClient.providerChain());
  if (!real.length) return { served: false }; // a chain that starts at the stub never leaves Node
  const started = Date.now();
  const call = await aiClient.invokeChainCapability('resume.structure', /** @type {any} */ (buildResumeRequest(rawText, real)), real);
  if (call.prior) return { served: false, prior: call.prior };
  const res = call.res;
  const attempted = aiClient.attemptedProviders(res);
  if (!res.ok) {
    if (res.terminal) throw new AiProviderError(res.error.message, { code: res.error.code });
    aiClient.recordServiceExhausted('resume.structure', attempted);
    return { served: false, prior: { tried: attempted, assumed: [] } };
  }
  const checked = getSchema('resumeParser.v2').safeParse(res.structuredData); // Zod stays the authority on the shape
  if (!checked.success) {
    logger.warn('resumeParser: the service answer failed validation, continuing locally', { provider: res.provider });
    return { served: false, prior: { tried: attempted, assumed: [] } };
  }
  aiClient.recordServiceSuccess(res, /** @type {any} */ ({ promptVersion: 'resumeParser.v2', chain: aiClient.providerChain(), started }));
  const security = res.security;
  if (security.suspicious || security.droppedSkills.length > 0) {
    logger.warn('resumeParser: defenses acted on this resume', { rules: security.rules, redactions: security.redactions, droppedSkillCount: security.droppedSkills.length });
  }
  return { served: true, value: { structuredData: checked.data, security } };
}

/**
 * @param {any} rawText
 * @param {{ version: any; build: (arg0: string) => any; }} prompt
 * @param {{ tried: never[]; assumed: string | any[]; } | { tried: any[]; assumed: never[]; } | undefined} prior
 */
async function structureLocally(rawText, prompt, prior) {
  const guarded = redactInjection(rawText);

  const data = await aiClient.complete({
    promptVersion: prompt.version,
    messages: prompt.build(guarded.text),
    prior,
    skipService: Boolean(prior), // the service already had its chance with these providers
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

/**
 * @param {any} rawText
 */
async function structureResume(rawText) {
  return /** @type {any} */ (await structureResumeDetailed(rawText)).structuredData;
}

/**
 * @param {{ fileBuffer: any, mimetype?: any }} param0
 */
async function parseResume({ fileBuffer }) {
  const rawText = await extractText(fileBuffer);
  const { structuredData, security } = /** @type {any} */ (await structureResumeDetailed(rawText));
  return { rawText, structuredData, security };
}

module.exports = { parseResume, structureResume, structureResumeDetailed, extractText, MAX_DOCX_XML_BYTES, MAX_DOCX_ENTRIES, MAX_PDF_PAGES, MAX_PDF_TEXT_CHARS };
