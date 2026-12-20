const { errorMessage } = require('../../lib/errorMessage');
const fs = require('node:fs');
const path = require('node:path');
const env = require('../../config/env');
const logger = require('../../config/logger');

// Score calibration (AI-05). The match score runs 0-100 but is not a probability: on the labeled
// data a raw "70" was a real fit far less (or more) often than 70% of the time. The lab
// (ai_service/, notebook 02) fits a monotone mapping from the raw score to the observed chance that the
// resume is a real fit and exports it as match-calibration.json; this module applies it.
//
// The mapping is only valid for the embedding model it was fitted on. So the function falls back to
// the IDENTITY (the raw score, unchanged) whenever it cannot be sure: no file, an unreadable or
// malformed file, a different schema version, or a different embedding provider or model than the
// one scoring now. It never throws and never makes a score worse than not calibrating.
//
// Calibration is monotone, so it never changes the ORDER of results; it changes what the number
// says. Callers keep the raw score alongside (`rawScore`).
const SCHEMA_VERSION = 1;
const DEFAULT_FILE = path.join(__dirname, 'match-calibration.json');
const KINDS = ['semantic', 'pairwise'];

const isNum = (/** @type {unknown} */ v) => typeof v === 'number' && Number.isFinite(v);
const nonDecreasing = (/** @type {any[]} */ list) => list.every((/** @type {number} */ v, /** @type {number} */ i) => i === 0 || v >= list[i - 1]);

// The same checks as ai_service/lab/calibration.py validate_calibration.
/**
 * @param {{ schemaVersion: number; generatedAt: any; dataVersion: any; embedding: { provider: any; model: any; }; models: { [s: string]: any; } | ArrayLike<any>; }} doc
 */
function validate(doc) {
  if (!doc || typeof doc !== 'object' || doc.schemaVersion !== SCHEMA_VERSION) return false;
  if (!doc.generatedAt || !doc.dataVersion) return false;
  if (!doc.embedding || !doc.embedding.provider || !doc.embedding.model) return false;
  if (!doc.models || typeof doc.models !== 'object' || Object.keys(doc.models).length === 0) return false;
  return Object.entries(doc.models).every(([kind, m]) => {
    if (!KINDS.includes(kind) || !m || !m.params) return false;
    if (m.method === 'platt') return isNum(m.params.a) && isNum(m.params.b);
    if (m.method === 'isotonic') {
      const { x, y } = m.params;
      return Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.length >= 1 && x.every(isNum) && y.every((v) => isNum(v) && v >= 0 && v <= 1) && nonDecreasing(x) && nonDecreasing(y);
    }
    return false;
  });
}

const cache = new Map(); // file -> validated document, or null

/**
 * @param {fs.PathOrFileDescriptor} file
 */
function load(file) {
  if (cache.has(file)) return cache.get(file);
  let doc = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (validate(parsed)) doc = parsed;
    else logger.warn('calibration file is not valid; scores are not calibrated', { file: path.basename(/** @type {any} */ (file)) });
  } catch (err) {
    if (/** @type {any} */ (err).code !== 'ENOENT') logger.warn('calibration file unreadable; scores are not calibrated', { file: path.basename(/** @type {any} */ (file)), error: errorMessage(err) });
  }
  cache.set(file, doc);
  return doc;
}

/**
 * @param {any} xs
 * @param {any} ys
 * @param {number} x
 */
function interpolate(xs, ys, x) {
  if (x <= xs[0]) return ys[0];
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  let i = 1;
  while (xs[i] < x) i += 1;
  const span = xs[i] - xs[i - 1];
  return span === 0 ? ys[i] : ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / span;
}

/**
 * @param {{ method: string; params: { a: number; b: number; x: any; y: any; }; }} model
 * @param {number} raw
 */
function probability(model, raw) {
  if (model.method === 'platt') return 1 / (1 + Math.exp(-(model.params.a * raw + model.params.b)));
  return interpolate(model.params.x, model.params.y, raw);
}

// -> { score, raw, calibrated }: `score` is what to show (0-100, integer), `calibrated` says whether
// the mapping was applied. `kind` is which scorer produced the number: 'semantic' (the seeker's
// chunk-level score) or 'pairwise' (a recruiter's whole-resume score).
/**
 * @param {any} raw
 */
function calibrateScore(raw, { kind = 'semantic', file = process.env.MATCH_CALIBRATION_FILE || DEFAULT_FILE } = {}) {
  const identity = { score: raw, raw, calibrated: false };
  if (!isNum(raw)) return identity;
  const doc = load(file);
  if (!doc) return identity;
  if (doc.embedding.provider !== env.ai.embeddingProvider || doc.embedding.model !== env.ai.embeddingModel) return identity;
  const model = doc.models[kind];
  if (!model) return identity;
  const p = Math.min(1, Math.max(0, probability(model, raw)));
  return { score: Math.round(p * 100), raw, calibrated: true };
}

const calibrate = (/** @type {any} */ raw, /** @type {{ kind?: string | undefined; file?: string | undefined; } | undefined} */ options) => calibrateScore(raw, options).score;

// For tests: forget cached files.
const resetCalibrationCache = () => cache.clear();

module.exports = { calibrate, calibrateScore, validate, resetCalibrationCache, SCHEMA_VERSION, DEFAULT_FILE };
