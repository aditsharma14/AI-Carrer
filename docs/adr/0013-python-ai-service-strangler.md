# 0013. AI capabilities move into a Python Flask service, one at a time

Status: Accepted   ·   Date: 2026-12-05   ·   Supersedes [0010](0010-no-python-ml-service-yet.md); amends [0001](0001-modular-monolith.md) and [0012](0012-offline-python-lab-and-score-calibration.md)

## Context

ADR 0010 declined a Python service because no measured limitation justified a second runtime. That constraint has been lifted by the owner: the AI capabilities
(matching and retrieval scoring, embeddings, the provider layer, resume parsing, the coach and the agent runtime) are to live in Python, with the notebooks
as the lab for the same code. This ADR records the boundary and the rules so the move does not erode the guarantees ADRs 0003, 0004, 0006 and 0011 give.
The reasons are the owner's direction and the maturity of the Python ecosystem for this work (scikit-learn, numpy, pydantic, embedding runtimes); they are
**not** a measured quality or latency gain, and nothing here claims one.

## Decision

1. **Node stays the product API**: authentication, sessions, tenants, RBAC, rate limits, queues (BullMQ), the database, audit, and every route the frontend calls.
   **Flask is stateless AI**: it receives what a request needs, returns a result, and keeps nothing. **It has no database access and no tenant knowledge** beyond what a
   single call carries. Tenant filtering and authorization happen in Node **before** any call; a text or vector sent to the service was chosen by Node.
2. **Strangler pattern, one capability at a time.** For each: (1) record golden inputs and outputs from the existing JavaScript, (2) implement it in Python,
   (3) prove parity against the goldens (exact for deterministic logic; a documented tolerance for scores), (4) switch Node to the service behind a per-capability
   flag (`AI_SERVICE_MATCH`, `AI_SERVICE_RETRIEVAL`, ...), (5) keep the JavaScript path as the fallback until parity has been green on `main` for the group, then delete it
   in its own commit. A capability with no JavaScript fallback answers **503 with a clear error** when the service is down.
3. **Flask, not FastAPI.** The service is a few synchronous, CPU-bound or outbound-HTTP endpoints behind gunicorn workers; it needs no async framework and no automatic
   OpenAPI generation, because the contracts are written first (`ai_service/contracts/`, one JSON Schema per endpoint) and both sides test against the same files. Flask is
   smaller and the owner's stated choice. Pydantic validates requests and responses.
4. **Service-to-service authentication**: an HMAC of method, path, a timestamp and the body hash with a shared secret, in `X-Service-Auth`, compared in constant time
   with a short clock window, on every call except `/health`. The secret comes from configuration, never the repository.
5. **Never log request text.** Structured logs carry a request id (propagated from Node), route, status and timings, and never a body, a resume or a message; validation
   errors are reported by location and type, not by the offending value. A test fails if text reaches the logs.
6. **The client is a circuit breaker, not a hope.** `backend/src/ai/serviceClient.js`: timeout, the existing breaker pattern, request id, validation of every response
   against the contract, and a `ai_service_calls_total` / degraded metric. A failure falls back or degrades; it is never an unhandled error.
7. **Tenant data never goes to Python by database access.** Where a Python tool needs tenant data (the agent runtime, Group 2), it calls back into Node through a
   narrow authenticated endpoint that applies the caller's tenant and permissions; Python holds no database credentials.
8. **One Python package, two entry points**: `ai_service` holds the service (`ai_service.service`) and the lab (`ai_service.lab`, notebooks, statistics) so the notebooks
   measure the code that ships. Python never calls Groq, Hugging Face or Ollama through the `openai` or `anthropic` packages; a CI check fails if either appears in any
   requirements file or import.

## Costs

A second runtime and image to build, patch and scan; a network hop with its own failure modes (down, slow, wrong), cold starts on a free-tier host, a contract to keep in
step on both sides, and two test stacks. Mitigations: flags per capability, JavaScript fallbacks until parity is proven, a breaker and degraded metric, contract tests on both
sides, a compose smoke test with the service up and down, and the tenant boundary above. The product must work with the service absent for every capability that keeps a
fallback; that is tested, not assumed.

## Rollback

Per capability: turn its flag off (the JavaScript path serves it; deleted only after parity has been green on `main`). Whole service: unset `AI_SERVICE_URL`. Per group:
`git revert` the group. Deleting a JavaScript implementation is its own commit so it can be reverted alone.

## Revisit when

Parity or a tolerance cannot be met for a capability (keep it in JavaScript and record why); the service's latency or memory does not fit the host; or the owner's direction changes.
