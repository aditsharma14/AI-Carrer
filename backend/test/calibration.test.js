import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const env = require('../src/config/env');
const { calibrate, calibrateScore, validate, resetCalibrationCache, DEFAULT_FILE } = require('../src/ai/calibration/calibrate');

// AI-05: the calibration function, with an identity fallback whenever it cannot be sure.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'calibration-'));
const metrics = { n: 10, cvBrier: 0.1, cvEce: 0.1, rawBrier: 0.2, rawEce: 0.2 };
const doc = (over = {}) => ({
  schemaVersion: 1,
  generatedAt: '2026-12-04',
  dataVersion: 'abc',
  embedding: { provider: env.ai.embeddingProvider, model: env.ai.embeddingModel },
  models: { semantic: { method: 'platt', params: { a: 0.1, b: -5 }, metrics } },
  ...over,
});
let n = 0;
const write = (content) => {
  const file = path.join(dir, `c${++n}.json`);
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return file;
};

beforeEach(() => resetCalibrationCache());

describe('calibrate', () => {
  it('applies a Platt curve: 1 / (1 + exp(-(a * raw + b)))', () => {
    const file = write(doc());
    expect(calibrate(50, { file })).toBe(50); // 0.5
    expect(calibrate(70, { file })).toBe(88); // 1 / (1 + e^-2) = 0.8808
    expect(calibrate(30, { file })).toBe(12); // 0.1192
    expect(calibrateScore(70, { file })).toEqual({ score: 88, raw: 70, calibrated: true });
  });

  it('interpolates an isotonic curve linearly and clips outside its range', () => {
    const file = write(doc({ models: { semantic: { method: 'isotonic', params: { x: [40, 60, 80], y: [0, 0.5, 1] }, metrics } } }));
    expect(calibrate(40, { file })).toBe(0);
    expect(calibrate(50, { file })).toBe(25);
    expect(calibrate(70, { file })).toBe(75);
    expect(calibrate(10, { file })).toBe(0); // below the fitted range: the lowest value
    expect(calibrate(99, { file })).toBe(100); // above: the highest
  });

  it('never reorders: a higher raw score never calibrates lower', () => {
    const file = write(doc());
    let last = -1;
    for (let raw = 0; raw <= 100; raw += 1) {
      const value = calibrate(raw, { file });
      expect(value).toBeGreaterThanOrEqual(last);
      last = value;
    }
  });

  it('keeps the kind separate and falls back for a kind that has no model', () => {
    const file = write(doc());
    expect(calibrateScore(70, { file, kind: 'pairwise' })).toEqual({ score: 70, raw: 70, calibrated: false });
  });
});

describe('identity fallback', () => {
  const identity = (raw, file) => expect(calibrateScore(raw, { file })).toEqual({ score: raw, raw, calibrated: false });

  it('when the file is missing', () => identity(70, path.join(dir, 'nope.json')));
  it('when the file is not JSON', () => identity(70, write('{ not json')));
  it('when the schema version differs', () => identity(70, write(doc({ schemaVersion: 2 }))));
  it('when the document is malformed', () => {
    identity(70, write(doc({ models: { semantic: { method: 'magic', params: {}, metrics } } })));
    identity(70, write(doc({ models: { semantic: { method: 'platt', params: { a: 'x', b: 1 }, metrics } } })));
    identity(70, write(doc({ models: { semantic: { method: 'isotonic', params: { x: [2, 1], y: [0, 1] }, metrics } } })));
  });
  it('when it was fitted on another embedding model', () => {
    identity(70, write(doc({ embedding: { provider: env.ai.embeddingProvider, model: 'some-other-model' } })));
    identity(70, write(doc({ embedding: { provider: 'huggingface', model: env.ai.embeddingModel } })));
  });
  it('when the raw score is not a number', () => {
    const file = write(doc());
    expect(calibrateScore(null, { file }).calibrated).toBe(false);
    expect(calibrateScore(undefined, { file }).calibrated).toBe(false);
    expect(calibrateScore(NaN, { file }).calibrated).toBe(false);
  });
});

describe('the committed calibration file', () => {
  it('is valid for this loader', () => {
    expect(validate(JSON.parse(fs.readFileSync(DEFAULT_FILE, 'utf8')))).toBe(true);
  });

  it('is not applied under the stub embedder (it was fitted on a real model), so default scores are raw', () => {
    // CI and local runs use the stub; the committed file names a real model.
    if (env.ai.embeddingProvider === 'stub') expect(calibrateScore(70)).toEqual({ score: 70, raw: 70, calibrated: false });
  });
});
