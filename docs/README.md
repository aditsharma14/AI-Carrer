# Documentation index

Every document in this folder, by what you want to do. Decision records are in [adr/](adr/README.md); the quality plan and its progress are in [quality/](quality/plan.md). A test (`backend/test/docsLinks.test.js`) fails if a document here is missing from this index or a link points at nothing.

## Start here

- [ARCHITECTURE.md](ARCHITECTURE.md): The system design
- [FRONTEND.md](FRONTEND.md): The frontend: design system, checks, how to update screenshots
- [DEPLOYMENT.md](DEPLOYMENT.md): Taking it to production
- [DEMO.md](DEMO.md): The public demo
- [OWNER-TASKS.md](OWNER-TASKS.md): Steps only the owner can do
- [EVIDENCE.md](EVIDENCE.md): Every number in these docs, with where it comes from

## Decisions and risks

- [RISK_REGISTER.md](RISK_REGISTER.md): Risks and what covers them
- [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md): What the drills found that stays: JWT rotation, Mongo elections, crash recovery time
- [CODEQL_TRIAGE.md](CODEQL_TRIAGE.md): Every open code-scanning alert: fixed, or a false positive with the reason to dismiss it
- [audit/round-1-fixes.md](audit/round-1-fixes.md): Audit round 1: each finding, its cause, the fix, the test and the evidence
- [PRIVACY_FLOWS.md](PRIVACY_FLOWS.md): Which fields leave the system on each AI call, and what is masked first
- [PROMPT_INJECTION_MEASUREMENT.md](PROMPT_INJECTION_MEASUREMENT.md): The scanner's blind result (5 of 30), what changed, and what a model that obeys an attack still cannot do
- [THREAT_MODEL.md](THREAT_MODEL.md): STRIDE per component
- [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md): Known debt and flaky-test records
- [GAP_ANALYSIS.md](GAP_ANALYSIS.md): What is built, what is missing
- [API_EVOLUTION.md](API_EVOLUTION.md): Versioning and feature flags

## Operating it

- [RUNBOOK.md](RUNBOOK.md): What to do when something fails
- [SLOS.md](SLOS.md): Proposed service level objectives
- [DRILLS.md](DRILLS.md): Five drills with postmortems
- [GAMEDAY.md](GAMEDAY.md): The simulated game day
- [GAMEDAY_POSTMORTEM.md](GAMEDAY_POSTMORTEM.md): What the game day found
- [BACKUP_RESTORE.md](BACKUP_RESTORE.md): Backup and restore
- [RELEASE.md](RELEASE.md): Releases and rollback
- [FIRST_DEPLOY_CHECK.md](FIRST_DEPLOY_CHECK.md): The first deploy and the proxy check
- [PUBLIC-ROUTE-LIMITS.md](PUBLIC-ROUTE-LIMITS.md): Every public route, its limits and what 100 honest people on one address experience (generated, tested)
- [QUEUE_OPERATIONS.md](QUEUE_OPERATIONS.md): Retries, dead letters, replay
- [CAPACITY.md](CAPACITY.md): Capacity model
- [COST_MODEL.md](COST_MODEL.md): Cost model
- [NOISY_NEIGHBOUR.md](NOISY_NEIGHBOUR.md): Per-tenant fairness
- [RESILIENCE.md](RESILIENCE.md): Retry, breaker and timeout helpers
- [FAILURE_MODES.md](FAILURE_MODES.md): Dependency by failure
- [CHAOS.md](CHAOS.md): Injected faults and the degraded behaviour
- [DATA_LIFECYCLE.md](DATA_LIFECYCLE.md): Export, delete, retention
- [CONSISTENCY.md](CONSISTENCY.md): Consistency model
- [CACHING.md](CACHING.md): Cache correctness
- [IDEMPOTENCY_OUTBOX.md](IDEMPOTENCY_OUTBOX.md): Idempotency keys and the outbox
- [AUDIT_AND_COST.md](AUDIT_AND_COST.md): Audit coverage and per-tenant cost
- [SECURITY_HARDENING.md](SECURITY_HARDENING.md): Security hardening
- [MASKING_AUDIT.md](MASKING_AUDIT.md): Masking recall and false positives

## How it is tested

- [FRONTEND_QUALITY.md](FRONTEND_QUALITY.md): Frontend gates
- [E2E_AND_COVERAGE.md](E2E_AND_COVERAGE.md): End-to-end tests and coverage gates
- [INTEGRATION_TESTING.md](INTEGRATION_TESTING.md): Real MongoDB and Redis
- [PROPERTY_TESTS.md](PROPERTY_TESTS.md): Property tests and the API fuzz
- [MUTATION_TESTING.md](MUTATION_TESTING.md): Mutation testing
- [MUTATION_NOTES.md](MUTATION_NOTES.md): Notes on surviving mutants
- [DIFFERENTIAL.md](DIFFERENTIAL.md): JavaScript against Python
- [TYPECHECK.md](TYPECHECK.md): Strict type checking
- [ARCHITECTURE_FITNESS.md](ARCHITECTURE_FITNESS.md): Architecture fitness checks
- [CODE_HEALTH.md](CODE_HEALTH.md): Code health ratchets
- [ROUTE_COVERAGE.md](ROUTE_COVERAGE.md): Route coverage matrix
- [UNUSED_CODE_SWEEP.md](UNUSED_CODE_SWEEP.md): Routes no screen calls and functions nothing calls, and what was done about each
- [PERFORMANCE.md](PERFORMANCE.md): Performance evidence
- [PERF_CASE_STUDY.md](PERF_CASE_STUDY.md): The tokenizer case study

## AI quality

- [AGENT_EVAL.md](AGENT_EVAL.md): Agent evaluation
- [RAG_EVAL.md](RAG_EVAL.md): RAG evaluation
- [RETRIEVAL_RESULTS.md](RETRIEVAL_RESULTS.md): Retrieval results
- [EMBEDDING_MODELS.md](EMBEDDING_MODELS.md): Embedding models
- [REAL_MODEL_RESULTS.md](REAL_MODEL_RESULTS.md): Real-model results
- [AI_LAB_RESULTS.md](AI_LAB_RESULTS.md): AI lab results
- [CONNECTORS.md](CONNECTORS.md): Import connectors

## History

- [OVERNIGHT_REPORT.md](OVERNIGHT_REPORT.md): Overnight report
- [PROGRESS_MASTER.md](PROGRESS_MASTER.md): Progress, combined
- [PHASE_0_APPROVAL_REVIEW.md](PHASE_0_APPROVAL_REVIEW.md): Phase 0 review
- [STAFF_ENGINEERING_AUDIT.md](STAFF_ENGINEERING_AUDIT.md): Staff engineering audit
- [STAFF_ENGINEERING_ROADMAP.md](STAFF_ENGINEERING_ROADMAP.md): Staff engineering roadmap
- [STAFF_TRANSFORMATION_PROGRESS.md](STAFF_TRANSFORMATION_PROGRESS.md): Staff transformation progress

