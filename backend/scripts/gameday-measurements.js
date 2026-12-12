const TARGETS = {
  outsideFaultErrorRate: 0.02,
  outsideFaultReadP95Ms: 1500,
  mongoSlowReadSamples: 10,
  mongoSlowReadP95HeadroomMs: 1500,
  recoveryMs: 30000,
  jobResolutionMs: 120000,
};

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

function measureReads(samples, faults) {
  const withinFault = (sample, fault) => sample.atMs >= fault.startMs && sample.atMs <= fault.endMs;
  const outside = samples.filter((sample) => !faults.some((fault) => withinFault(sample, fault)));
  const mongoFault = faults.find((item) => item.name === 'mongo-slow');
  const mongoSlow = samples.filter((sample) => mongoFault && withinFault(sample, mongoFault));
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
  if (!reads.outsideFaultRequests) failures.push('no read load samples outside injected fault windows');
  if (reads.outsideFaultErrorRate === null || reads.outsideFaultErrorRate > TARGETS.outsideFaultErrorRate) {
    failures.push(`outside-fault read error rate exceeded ${TARGETS.outsideFaultErrorRate}`);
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
  return { targets: TARGETS, reads, failures, passed: failures.length === 0 };
}

module.exports = { TARGETS, percentile, measureReads, evaluate };
