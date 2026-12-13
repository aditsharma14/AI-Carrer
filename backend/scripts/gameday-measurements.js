const TARGETS = {
  outsideFaultErrorRate: 0.02,
  outsideFaultReadP95Ms: 1500,
  outsideFaultReadSamples: 40,
  mongoSlowReadSamples: 10,
  mongoSlowReadP95HeadroomMs: 1500,
  recoveryMs: 30000,
  jobResolutionMs: 120000,
};

const REQUEST_BUDGET = {
  maxGeneralRequestsPer60s: 100,
  loadWindowMs: 60000,
  steadyReadIntervalMs: 1200,
  mongoReadBurstRequests: 20,
  readIdentitySetupRequests: 3,
  mongoFaultIdentitySetupRequests: 3,
  mongoColdProbeRequests: 1,
  aiFallbackRequests: 3,
  postRecoveryReadSamplesPerIdentity: 20,
  jobStatusPollIntervalMs: 2000,
  jobIdentitySetupAndSubmissionRequests: 8,
  maxMongoRecoveryChecksPer60s: 30,
};

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

function plannedGeneralRequestBudgetsPer60s() {
  return {
    loadIdentity: Math.ceil(REQUEST_BUDGET.loadWindowMs / REQUEST_BUDGET.steadyReadIntervalMs)
      + REQUEST_BUDGET.readIdentitySetupRequests
      + REQUEST_BUDGET.aiFallbackRequests
      + REQUEST_BUDGET.postRecoveryReadSamplesPerIdentity,
    mongoFaultIdentity: REQUEST_BUDGET.mongoFaultIdentitySetupRequests + REQUEST_BUDGET.mongoReadBurstRequests,
    mongoColdProbeIdentity: REQUEST_BUDGET.mongoFaultIdentitySetupRequests + REQUEST_BUDGET.mongoColdProbeRequests,
    jobIdentity: Math.ceil(REQUEST_BUDGET.loadWindowMs / REQUEST_BUDGET.jobStatusPollIntervalMs)
      + REQUEST_BUDGET.jobIdentitySetupAndSubmissionRequests
      + REQUEST_BUDGET.maxMongoRecoveryChecksPer60s
      + REQUEST_BUDGET.postRecoveryReadSamplesPerIdentity,
  };
}

function isWithinFaultOrRecoveryWindow(sample, fault) {
  if (!Number.isFinite(sample.atMs)) return false;
  const faultEndedAt = fault.faultEndedAtMs ?? fault.endMs;
  const windowEnd = Math.max(fault.endMs ?? faultEndedAt, faultEndedAt + TARGETS.recoveryMs);
  return sample.atMs >= fault.startMs && sample.atMs <= windowEnd;
}

function countRateLimitResponses(timeline = [], faults = []) {
  const responses = timeline.filter((sample) => sample.status === 429);
  const outsideFaultOrRecoveryWindows = responses.filter(
    (sample) => !faults.some((fault) => isWithinFaultOrRecoveryWindow(sample, fault))
  ).length;
  return {
    total: responses.length,
    insideFaultOrRecoveryWindows: responses.length - outsideFaultOrRecoveryWindows,
    outsideFaultOrRecoveryWindows,
  };
}

function measureReads(samples, faults) {
  const outside = samples.filter(
    (sample) => !faults.some((fault) => isWithinFaultOrRecoveryWindow(sample, fault))
  );
  const mongoFault = faults.find((item) => item.name === 'mongo-slow');
  const mongoSlow = samples.filter((sample) => (
    mongoFault && sample.atMs >= mongoFault.startMs && sample.atMs <= mongoFault.endMs
  ));
  const mongoSlowReadP95Ms = percentile(mongoSlow.map((sample) => sample.durationMs), 95);
  const mongoSlowReadP95TargetMs = mongoFault
    ? mongoFault.injectedDelayMs + TARGETS.mongoSlowReadP95HeadroomMs
    : null;
  const errors = outside.filter((sample) => sample.status < 200 || sample.status >= 300).length;
  return {
    outsideFaultRequests: outside.length,
    outsideFaultErrorRate: outside.length ? errors / outside.length : null,
    outsideFaultReadP95Ms: percentile(outside.map((sample) => sample.durationMs), 95),
    mongoSlowReadRequests: mongoSlow.length,
    mongoSlowReadP95Ms,
    mongoSlowReadP95TargetMs,
    mongoSlowReadP95Status: mongoSlow.length < TARGETS.mongoSlowReadSamples
      ? 'insufficient samples'
      : mongoSlowReadP95Ms <= mongoSlowReadP95TargetMs ? 'passed' : 'failed',
  };
}

function evaluate(report) {
  const failures = [];
  const reads = measureReads(report.reads, report.faults);
  const rateLimitResponses = countRateLimitResponses(report.timeline, report.faults);
  if (!reads.outsideFaultRequests) failures.push('no read load samples outside injected fault windows');
  if (reads.outsideFaultRequests < TARGETS.outsideFaultReadSamples) {
    failures.push(`outside-fault read samples below ${TARGETS.outsideFaultReadSamples}`);
  }
  if (reads.outsideFaultErrorRate === null || reads.outsideFaultErrorRate > TARGETS.outsideFaultErrorRate) {
    failures.push(`outside-fault read error rate exceeded ${TARGETS.outsideFaultErrorRate}`);
  }
  if (rateLimitResponses.outsideFaultOrRecoveryWindows > 0) {
    failures.push(`429 rate-limit responses outside fault/recovery windows: ${rateLimitResponses.outsideFaultOrRecoveryWindows}`);
  }
  if (reads.outsideFaultReadP95Ms === null || reads.outsideFaultReadP95Ms > TARGETS.outsideFaultReadP95Ms) {
    failures.push(`outside-fault read p95 exceeded ${TARGETS.outsideFaultReadP95Ms} ms`);
  }
  if (reads.mongoSlowReadP95Status === 'failed') {
    failures.push(`Mongo-slow read p95 exceeded injected delay plus ${TARGETS.mongoSlowReadP95HeadroomMs} ms`);
  }
  for (const fault of report.faults) {
    if (fault.recoveryMs === null || fault.recoveryMs > TARGETS.recoveryMs) {
      failures.push(`${fault.name} recovery exceeded ${TARGETS.recoveryMs} ms`);
    }
  }
  if (!report.aiFallbackDuringKill) failures.push('AI route did not demonstrate JavaScript fallback during AI-service kill');
  if (!report.jobs.length) failures.push('queue backlog fault accepted no jobs');
  for (const job of report.jobs) {
    if (job.elapsedMs > TARGETS.jobResolutionMs || (!job.terminal && !job.retryObserved)) {
      failures.push(`accepted job ${job.id} had no terminal state or retry within ${TARGETS.jobResolutionMs} ms`);
    }
  }
  return { targets: TARGETS, reads, rateLimitResponses, failures, passed: failures.length === 0 };
}

module.exports = {
  TARGETS,
  REQUEST_BUDGET,
  percentile,
  plannedGeneralRequestBudgetsPer60s,
  countRateLimitResponses,
  measureReads,
  evaluate,
};
