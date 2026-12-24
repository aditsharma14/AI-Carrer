# API evolution and feature flags (S4)

## Policy for `/api/v1`
- **Within v1 changes are additive only:** new routes, new optional request fields, new response fields. Clients must ignore response fields they do not know. Removing or renaming a route, a field or an error code, tightening validation, or changing a field's type is breaking and needs v2 or the deprecation path below.
- **Every response carries `API-Version: 1`.**
- **Deprecation path:** mark the route with `deprecated({ sunset, successor })` (`middleware/deprecation.middleware.js`): responses get `Deprecation: true`, `Sunset: <HTTP date>` and `Link: <successor>; rel="successor-version"`, and each call increments `api_deprecated_calls_total{route}`. The route is removed only after its sunset date has passed and that counter has been zero for a full release cycle. No route is deprecated today, so no counter data exists.
- **A gate, not just a policy:** `test/apiSurface.test.js` compares the router against `test/fixtures/apiSurface.json` (63 METHOD+path entries). A route that disappears fails the test (breaking); a new route fails it until `node scripts/api-snapshot.js --write` records it and the diff is reviewed. It checks method and path only, **not request or response shapes**; those are covered where contracts exist (`uiApiContract.test.js`, the AI-service contract files).

## Feature flags (`lib/flags.js`, `FEATURE_FLAGS` JSON)
- `enabled: false` is a kill switch (wins over everything); `orgs` is an allowlist; `percent` rolls out by a stable hash of (flag, organization), so an organization never flips back and forth and raising the percentage only adds organizations; anything unset or malformed gives the call site's default, so a typo cannot switch a feature off.
- **Wired to:** `coachSemanticCache` and `coachGrounding` in `coaching.service.js`, both default ON, both tested off (`coachCacheAndStream.test.js`). Flags are read at call time from the environment, so a restart applies a change; there is no admin UI and no per-user targeting.
- **Not covered:** the older `AI_SERVICE_*` strangler flags keep their own mechanism (`config/env.js`); they were not migrated.

## OpenAPI (R-15)
`GET /api/v1/openapi.json` serves an OpenAPI 3.1 document generated from the real route table and each route's Zod validation schema (`backend/src/openapi/`). A committed copy is `docs/openapi.json`; regenerate with `node backend/scripts/openapi.js --write`. `backend/test/openapi.test.js` fails when a route has no one-line summary in `openapi/descriptions.js` (undocumented route), when a summary has no route, when the committed copy drifts, and when a frontend `axiosClient` call matches no documented operation. Not described: response bodies (the code has no response schemas); only the shared error shape and the status classes.

## Public API quality (D6)

- **Breaking-change detector:** `node ops/api/breaking-changes.js` diffs the generated OpenAPI document with `docs/openapi.v1.snapshot.json` (the accepted v1). A removed route, method or response, a parameter that became required, a new required body field, a changed type, a lost enum value, a tightened limit, or a public route that now needs a token fails CI; additions pass. `--accept` rewrites the snapshot, a deliberate decision.
- **Idempotency contract in the spec:** every route behind `idempotent()` documents the optional `Idempotency-Key` header (8 to 128 characters of letters, digits, - or _) and the 422 for a reused key; the behaviour is tested in `test/integration/idempotencyOutbox.test.js`.
- **Rate-limit headers in the spec:** `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` on success, `Retry-After` on a 429; `test/apiContract.test.js` checks the limiter really sends them. The 429 body now goes through the error funnel (it carries `requestId`; it used to be `{ code, message }` only).
- **Contract tests generated from the spec:** for every request body, a sample built from the spec passes the real validation schema and dropping any required field fails it (two cross-field rules are listed by name).
- **Pagination:** cursor-only with a fixed page size; `limit` exists on `GET /audit-log` and `GET /candidates/search` only (OBS-P1 in the debt register).

## Deliberate breaks of v1 (snapshot accepted)

- **2026-12-24, `POST /organizations/invites` and `PATCH /organizations/members/{membershipId}`: the role `interviewer` is no longer accepted** (Phase 3, P2-04). The role led to a dead end: nothing assigns an interviewer to a candidate and every job and candidate route is closed to it (OBS-I1 in docs/TECHNICAL_DEBT.md). Existing interviewers keep the role; a pending invitation sent as interviewer can still be accepted. A client that sent `interviewer` now gets a 400.
- **2026-12-24, `PATCH /users/me` no longer takes `email`** (Phase 3, P2-15, ADR 0043): a body with `email` is a 400; the address is changed with the new `POST /users/me/email` and `POST /auth/confirm-email-change`.
