# Architecture decision records

A decision record explains **why** something is built the way it is: the situation, the
options that were weighed, what was chosen, what it costs, and **what would make us change
our minds**. The code shows what was built; these show what was rejected and why.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-modular-monolith.md) | One deployable, organised as modules, not microservices | Accepted |
| [0002](0002-deterministic-scores-llm-explains.md) | Scores are computed by code; the model only explains them | Accepted |
| [0003](0003-single-ai-chokepoint.md) | Every AI call goes through one client, and its output is validated | Accepted |
| [0004](0004-prompt-injection-defense.md) | Resume text is attacker input: three defense layers, measured | Accepted |
| [0005](0005-provider-fallback-and-breaker.md) | Fall back between chat providers with a circuit breaker; never for embeddings | Accepted |
| [0006](0006-tenant-isolation.md) | Tenant isolation by convention, with a safety net and known gaps | Accepted |
| [0007](0007-synthetic-evaluation-and-gate.md) | Evaluate AI quality on labeled synthetic data and gate merges on it | Accepted |
| [0008](0008-embeddings-on-demand.md) | Embed on demand now; add a vector store when measured limits are hit | Accepted (deferred) |
| [0009](0009-persisted-embeddings-and-mongodb-vector-search.md) | Persist embeddings; search them in MongoDB until measured size says otherwise | Accepted |
| [0010](0010-no-python-ml-service-yet.md) | No Python ML service yet; Python stays in an offline lab | Superseded by 0013 |
| [0011](0011-agent-runtime-budgets-and-approval.md) | One agent runtime: a tool registry, a budgeted loop, and approval for writes | Accepted |
| [0012](0012-offline-python-lab-and-score-calibration.md) | An offline Python lab; the Node app consumes one calibration artifact | Accepted |
| [0013](0013-python-ai-service-strangler.md) | AI capabilities move into a Python Flask service, one at a time (strangler) | Accepted |
| [0014](0014-mask-protected-attributes-before-scoring.md) | Mask the name and graduation year before a resume is embedded or scored (R-33) | Accepted |
| [0015](0015-account-lifecycle.md) | Account lifecycle: hashed single-use tokens, inventory-driven pseudonymising erase (AUTH-01, DATA-02, R-06) | Accepted |
| [0016](0016-fail-fast-config-schema.md) | Every environment variable is declared in one schema, and a bad deployment refuses to boot | Accepted |
| [0017](0017-idempotency-keys-and-outbox.md) | Idempotency keys for retried writes and a transactional outbox for follow-up work | Accepted |
| [0018](0018-resilience-primitives.md) | One composable resilience layer: timeout, jittered retry, bulkhead, circuit breaker | Accepted |
| [0019](0019-per-org-fairness.md) | Per-organization AI quota, in-flight bulkhead and queue fairness against a noisy neighbour | Accepted |
| [0020](0020-alerts-and-slos-as-code.md) | Alert rules and SLO targets are code, generated and drift-tested, with a runbook entry each | Accepted |
| [0021](0021-backup-restore-in-javascript.md) | Backup and restore in plain JavaScript with verification, restore-tested in CI | Accepted |
| [0022](0022-ratchets-not-thresholds.md) | Quality gates are ratchets: a number may move one way only | Accepted |
| [0023](0023-openapi-from-the-route-table.md) | The OpenAPI document is generated from the route table and the validation schemas | Accepted |
| [0024](0024-verified-release-and-staging-in-ci.md) | A release is verified before it is published, and staging runs in CI | Accepted |
| [0025](0025-audit-floor-and-tenant-metrics.md) | Every mutating route writes an audit event, and usage metrics carry a bounded tenant label | Accepted |
| [0026](0026-hardened-runtime-images.md) | Runtime images are distroless (Node) or Alpine (Python), and every image must scan at zero HIGH and CRITICAL | Accepted |
| [0027](0027-file-size-gate.md) | No source file over 300 lines in backend/src or ai_service/src, enforced by a test | Accepted |
| [0028](0028-injection-scanner-families-and-variants.md) | The injection scanner matches technique families and normalised variants; the Python port is generated from the JavaScript patterns | Accepted |
| [0029](0029-design-tokens-dark-theme-and-radix-kit.md) | Design tokens with a generated dark theme; Radix for dialog, menu and tooltip; forms on zod/mini | Accepted |
| [0030](0030-real-browser-gates-and-linux-screenshot-baselines.md) | Layout, axe, keyboard and visual checks in a real browser; baselines made in the CI Linux image; Lighthouse budgets | Accepted |
| [0031](0031-fonts-from-our-own-origin-and-public-pages-that-make-no-claims.md) | Self-hosted font with a metric-matched fallback; public pages state only what is true | Accepted |
| [0032](0032-page-level-tests-against-a-fake-api-and-a-coverage-gate-near-the-measured-level.md) | Page-level tests against a fake API (MSW); coverage gate just under the measured level | Accepted |
| [0033](0033-start-serving-only-after-the-unique-indexes-are-built.md) | Start serving only after the unique indexes are built; fail the start if a build fails | Accepted |
| [0034](0034-a-heartbeat-renews-the-job-lease-and-every-claim-has-its-own-token.md) | A heartbeat renews the job lease, every claim has its own token, a job reclaimed too often stops for review | Accepted |
| [0035](0035-one-function-masks-every-resume-field-a-run-has-a-maximum-time-and-the-claim-that-completed-a-parse-deletes-its-file.md) | One function masks every resume field and the account name; a run has a maximum time; the claim that completed a parse deletes its file | Accepted |
| [0036](0036-a-job-is-published-closed-and-reopened-and-never-goes-back-to-draft.md) | A job is published, closed and reopened, and never goes back to draft; closing keeps the applications | Accepted |
| [0037](0037-an-invitation-is-answered-by-the-person-it-is-for-and-only-accepting-makes-them-active.md) | An invitation is answered by the person it is for, and only accepting makes them active | Accepted |

## Template

```markdown
# NNNN. Title

Status: Proposed | Accepted | Superseded by NNNN   ·   Date: YYYY-MM-DD

## Context
The forces at play: what problem, what constraints, what we knew.

## Options considered
Each with its real strengths and costs.

## Decision
What we chose, in one or two sentences.

## Consequences
What gets easier, what gets harder, what we now have to live with.

## Revisit when
The measurable condition that would make us change this.
```

Decisions are never edited away. When one changes, write a new record and mark the old one
superseded, so the history of the reasoning stays readable.
| [0038](0038-withdrawn-is-a-final-status-only-the-candidate-sets-and-it-leaves-the-rankings.md) | Withdrawn is a final status only the candidate sets, and it takes the application out of counts and rankings | Accepted |
| [0039](0039-a-person-reads-their-own-notifications-across-organizations-and-a-seeker-is-told-when-a-recruiter-moves-their-application.md) | A person reads their own notifications across organizations, and a seeker is told when a recruiter moves their application | Accepted |
| [0040](0040-the-last-active-administrator-cannot-be-removed-and-two-removals-at-once-are-serialized-on-the-organization.md) | The last active administrator cannot be removed, and two removals at once are serialized on the organization | Accepted |
| [0041](0041-an-administrator-can-change-a-role-and-the-last-active-administrator-cannot-be-demoted-under-the-same-organization-lock-as-removal.md) | An administrator can change a role, and the last active administrator cannot be demoted, under the same organization lock as removal | Accepted |
| [0042](0042-invitations-are-for-a-verified-address-and-an-invitation-sent-before-the-account-existed-is-handed-over-when-the-address-is-verified.md) | Invitations are for a verified address, and an invitation sent before the account existed is handed over when the address is verified | Accepted |
| [0043](0043-changing-the-sign-in-email-needs-the-current-password-and-a-link-to-the-new-address-and-ends-every-session.md) | Changing the sign-in email needs the current password and a link to the new address, and ends every session | Accepted |
| [0044](0044-every-request-a-page-sends-is-checked-against-the-api-validators-and-every-failed-save-shows-one-message.md) | Every request a page sends is checked against the API's validators, and every failed save shows one message | Accepted |
| [0045](0045-sign-in-is-limited-per-account-and-per-address-before-the-password-is-hashed-and-returning-devices-have-reserved-places-in-the-hash-line.md) | Sign-in is limited per account and per address before the password is hashed, and returning devices have reserved places in the hash line | Accepted |
| [0046](0046-candidate-lists-and-searches-have-a-bounded-cost-and-a-cached-summary-follows-the-resume.md) | Candidate lists and searches have a bounded cost, and a cached summary follows the resume | Accepted |
| [0047](0047-with-real-email-connected-sign-up-answers-a-known-address-like-a-new-one-and-mails-its-owner.md) | With real email connected, sign-up answers a known address like a new one and mails its owner | Accepted |
| [0048](0048-the-frontend-bundle-lost-the-charting-and-tooltip-libraries-and-its-budget-came-down.md) | The frontend bundle lost the charting and tooltip libraries, and its budget came down |
