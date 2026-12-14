# Audit coverage, per-tenant cost, error reporting (R7)

## Every mutating route is audited
- Services write specific events for the actions that matter (`member.invited`, `org.settings_updated`, `auth.login`, `auth.signup`, ...), through `audit.service.record()`.
- `backend/src/middleware/auditMutations.js` is the floor under them: when a signed-in user's POST/PUT/PATCH/DELETE succeeds (status below 400) and no service wrote an event during that request, it records `http.<method> <route pattern>` with the actor, the organization (null for account-level routes), the status and the request id. Never the body or the raw URL (ids are not in the pattern).
- `backend/test/auditCoverage.test.js` walks the real route table: every mutating route is either authenticated (so the middleware applies) or listed as a public route with the audit action its service writes (checked to exist in the source) or a reason. A new unauthenticated mutating route fails the test until it is listed.
- Found and fixed: sign-up wrote no audit event (`auth.signup` added). Not audited by design: `POST /auth/refresh` (reason in the test).
- Cost: one extra insert per successful mutation without a specific event, after the response is sent; a failed insert is logged, never returned.
- Not covered: failed (4xx/5xx) mutations are not audited; reads are not audited except the ones services already record (`candidate.viewed`). The middleware and coverage test run on a fake record; the integration suites exercise the real insert.

## Per-tenant usage and cost
Metrics on `/metrics`: `tenant_requests_total{tenant,status_class}`, `tenant_ai_calls_total{tenant,outcome}`, `tenant_ai_tokens_total{tenant,direction}`, `tenant_ai_cost_usd_total{tenant}`.
- The cost is an estimate from `AI_PRICING` (a provider without a price counts as zero).
- Cardinality is capped: the first 50 tenants a process sees get a series, later ones are `other`; work with no tenant in scope (queue workers, public routes) is `none`. So per-tenant AI cost from queue workers is attributed to `none` today; attributing it needs the job to carry the tenant into the worker's context (not done).
- Counters are per process and reset on restart: use `increase()` and sum across instances.
- Example: `topk(5, sum by (tenant) (increase(tenant_ai_cost_usd_total[1d])))`.

## Error reporting (off by default)
`SENTRY_DSN` (empty by default) enables posting server errors (5xx) to a Sentry-compatible endpoint (`backend/src/lib/errorReporter.js`). It sends the error type, message and stack with email-shaped strings masked, the request id, the tenant id and the route pattern; never bodies, headers or cookies. Two-second timeout, at most 5 in flight, never throws. `SENTRY_ENVIRONMENT` sets the environment tag. Tested against a stubbed `fetch`; no real Sentry project was contacted.

## Update: worker cost attribution
Queue jobs now run inside their organization's context (`runAiJob` wraps each job in `runWithTenant(job.data.orgId)`), so AI spend and log lines made by the worker carry the job's tenant instead of `none`. Tested in `backend/test/workerTenantAttribution.test.js` (handler sees the tenant, cost lands on it, concurrent jobs do not leak into each other). Jobs that are not AI jobs (notification, email, analytics) do not spend AI cost and are unchanged.
