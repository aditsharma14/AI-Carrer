# 0044. Every request a page sends is checked against the API's validators, and every failed save shows one message

Status: Accepted   ·   Date: 2026-12-24

## Context

Phase 2 found the Jobs list and the job-matching page answering 400 ("Something went wrong") on arrival, because they sent `status=` and `search=` with empty values, and 19 of the 26 mutations showing nothing at all when they failed (P2-01, P2-02). Both passed their tests: the frontend tests talk to a fake API that accepts anything, and the backend tests send valid requests.

Bisect (P2-01): the schema (`status` is an enum) and the empty-string parameters are both in the initial commit (`d10a339`, 2026-08-06). `validate` read `schemas.body` off a Zod object and checked nothing until `7332e96` (2026-11-29, "make request validation actually run"), which is when `status=` began to be refused. No test caught it because no test compared what a page sends with what the validators accept.

## Decision

1. **The request contract.** `frontend/src/test/contract.js` checks every request any frontend test sends (method, path, query, JSON body: required, type, enum, length, pattern, range) against `docs/openapi.json`, which `backend/test/apiContract.test.js` proves is generated from the Zod schemas the routes run. `setup.js` fails a test that sent a request the API would refuse, unless it says so with `allowContractViolations()`. `pages.contract.test.jsx` opens every page as each role that can see it and uses the filters.
2. **Empty parameters are not sent.** The axios request interceptor drops `''` (and `null`) query values; `undefined` was already dropped by axios.
3. **One default error handler.** `createQueryClient` has a `MutationCache` whose `onError` shows `messageToShow(error)` as a toast for every failed mutation; the same text twice is one toast. A server sentence for a 4xx is shown as written, a bare "Validation failed" and every 5xx get our wording, never the technical text. A mutation can set `meta.errorMessage`; it cannot switch the message off. A scan test fails when a mutation defines its own `onError` or a component calls `toast.error` (refresh state with `onSettled`).
4. **Input is kept.** Forms do not reset on a failed submit; a test per form (job, team invite, organization settings, change email) fails the request and checks the typed text is still there.

## Consequences

- A fixture with an id that is not an ObjectId, or a token that is too short, now fails its test; the fixtures were corrected.
- The contract covers what the pages ask for in tests. A page whose request is not exercised by any test is not covered.
- The default message is a toast; a failure inside a form that also shows an inline error shows both.

## Revisit when

The API gets response schemas (the contract could then check what a page expects back), or a page needs its own wording for an error code.

## Enforced by

- Tests: `frontend/src/test/pages.contract.test.jsx`, `frontend/src/test/mutationErrors.test.jsx`, `frontend/src/shared/api/axiosClient.test.js`; the failing output before the change is in `docs/evidence/phase3/`.
