import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { evaluate, percentile } = require('../scripts/gameday-measurements');

const passing = () => ({
  reads: [
    { atMs: 1000, durationMs: 100, status: 200 },
    { atMs: 2000, durationMs: 150, status: 200 },
    { atMs: 12000, durationMs: 2800, status: 200 },
  ],
  faults: [
    { name: 'ai-service-kill', startMs: 5000, endMs: 7000, recoveryMs: 3000 },
    { name: 'mongo-slow', startMs: 11000, endMs: 13000, recoveryMs: 2000 },
  ],
  aiFallbackDuringKill: true,
  jobs: [{ id: 'synthetic-job', terminal: true, retryObserved: false, elapsedMs: 3000 }],
});

describe('simulated game-day measurement gates', () => {
  it('uses nearest-rank p95 and passes at the configured boundaries', () => {
    expect(percentile([100, 200, 300, 400], 95)).toBe(400);
    expect(evaluate(passing()).passed).toBe(true);
  });

  it('fails when fallback, incident recovery, or accepted-job resolution misses its target', () => {
    const report = passing();
    report.aiFallbackDuringKill = false;
    report.faults[0].recoveryMs = 30001;
    report.jobs[0] = { id: 'lost', terminal: false, retryObserved: false, elapsedMs: 120001 };

    expect(evaluate(report).failures).toEqual([
      'ai-service-kill recovery exceeded 30000 ms',
      'AI route did not demonstrate JavaScript fallback during AI-service kill',
      'accepted job lost had no terminal state or retry within 120000 ms',
    ]);
  });

  it('requires each accepted job to reach a terminal state or a retry within 120 seconds', () => {
    const report = passing();
    report.jobs = [
      { id: 'late-terminal', terminal: true, retryObserved: false, elapsedMs: 120001 },
      { id: 'retried', terminal: false, retryObserved: true, elapsedMs: 120000 },
    ];

    expect(evaluate(report).failures).toEqual([
      'accepted job late-terminal had no terminal state or retry within 120000 ms',
    ]);
  });
});
