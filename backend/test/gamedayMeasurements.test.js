import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  evaluate,
  percentile,
  TARGETS,
  REQUEST_BUDGET,
  plannedGeneralRequestBudgetsPer60s,
} = require('../scripts/gameday-measurements');

const passing = () => ({
  reads: [
    { atMs: 1000, durationMs: 100, status: 200 },
    { atMs: 2000, durationMs: 150, status: 200 },
    { atMs: 12000, durationMs: 2800, status: 200 },
    ...Array.from({ length: 40 }, (_, index) => ({
      atMs: 100 + index * 100,
      durationMs: 100 + (index % 3),
      status: 200,
    })),
  ],
  faults: [
    { name: 'ai-service-kill', startMs: 5000, endMs: 7000, recoveryMs: 3000 },
    { name: 'mongo-slow', startMs: 11000, endMs: 13000, recoveryMs: 2000, injectedDelayMs: 1000 },
  ],
  aiFallbackDuringKill: true,
  jobs: [{ id: 'synthetic-job', terminal: true, retryObserved: false, elapsedMs: 3000 }],
});

describe('simulated game-day measurement gates', () => {
  it('uses nearest-rank p95 and passes at the configured boundaries', () => {
    expect(percentile([100, 200, 300, 400], 95)).toBe(400);
    expect(evaluate(passing()).passed).toBe(true);
  });

  it('requires at least 40 outside-fault reads', () => {
    const report = passing();
    report.reads = [
      ...Array.from({ length: 39 }, (_, index) => ({
        atMs: 1000 + index * 50,
        durationMs: 100,
        status: 200,
      })),
      { atMs: 12000, durationMs: 1000, status: 200 },
    ];

    const result = evaluate(report);

    expect(result.reads.outsideFaultRequests).toBe(39);
    expect(result.failures).toContain('outside-fault read samples below 40');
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

  it('reports insufficient Mongo samples without passing or failing the p95 check', () => {
    const report = passing();
    report.reads[2].durationMs = 4045;

    const result = evaluate(report);

    expect(result.reads.mongoSlowReadRequests).toBe(1);
    expect(result.reads.mongoSlowReadP95Status).toBe('insufficient samples');
    expect(result.failures.some((failure) => failure.includes('Mongo-slow read p95'))).toBe(false);
  });

  it('checks Mongo p95 against injected delay plus 1500 ms when there are at least 10 samples', () => {
    const report = passing();
    report.reads = Array.from({ length: 10 }, (_, index) => ({
      atMs: 12000,
      durationMs: index === 9 ? 2500 : 1000,
      status: 200,
    }));

    const boundaryResult = evaluate(report);

    expect(boundaryResult.reads.mongoSlowReadP95TargetMs).toBe(2500);
    expect(boundaryResult.reads.mongoSlowReadP95Status).toBe('passed');
    expect(boundaryResult.failures.some((failure) => failure.includes('Mongo-slow read p95'))).toBe(false);

    report.reads[9].durationMs = 2501;
    const result = evaluate(report);

    expect(result.reads.mongoSlowReadP95Status).toBe('failed');
    expect(result.failures).toContain('Mongo-slow read p95 exceeded injected delay plus 1500 ms');
  });

  it('keeps each synthetic user under 100 planned general requests per 60 seconds', () => {
    const budgets = plannedGeneralRequestBudgetsPer60s();

    expect(Math.max(...Object.values(budgets))).toBeLessThanOrEqual(REQUEST_BUDGET.maxGeneralRequestsPer60s);
    expect(REQUEST_BUDGET.steadyReadIntervalMs).toBeGreaterThanOrEqual(1000);
    expect(REQUEST_BUDGET.jobStatusPollIntervalMs).toBeGreaterThanOrEqual(2000);
    expect(REQUEST_BUDGET.postRecoveryReadSamplesPerIdentity * 2).toBe(TARGETS.outsideFaultReadSamples);
  });

  it('fails on any 429 outside a fault and its 30-second recovery window', () => {
    const report = passing();
    report.reads = [
      { atMs: 1000, durationMs: 100, status: 200 },
      { atMs: 2000, durationMs: 150, status: 200 },
      { atMs: 12000, durationMs: 2800, status: 200 },
    ];
    report.reads.push({ atMs: 44001, durationMs: 10, status: 429 });
    report.timeline = [{
      atMs: 44001,
      status: 429,
    }];

    const result = evaluate(report);

    expect(result.rateLimitResponses).toEqual({
      total: 1,
      insideFaultOrRecoveryWindows: 0,
      outsideFaultOrRecoveryWindows: 1,
    });
    expect(result.reads.outsideFaultErrorRate).toBe(1 / 3);
    expect(result.failures).toContain('429 rate-limit responses outside fault/recovery windows: 1');
  });

  it('records 429s inside the owner-approved recovery window separately', () => {
    const report = passing();
    report.timeline = [{
      atMs: 37000,
      status: 429,
    }];
    report.faults = [
      { name: 'queue-backlog', startMs: 30000, faultEndedAtMs: 35000, endMs: 35500, recoveryMs: 500 },
    ];
    report.reads = [{ atMs: 37000, durationMs: 10, status: 429 }];

    const result = evaluate(report);

    expect(result.rateLimitResponses).toEqual({
      total: 1,
      insideFaultOrRecoveryWindows: 1,
      outsideFaultOrRecoveryWindows: 0,
    });
    expect(result.reads.outsideFaultRequests).toBe(0);
  });
});
