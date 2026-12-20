# Schemathesis fuzz against the production-overlay stack (20 Dec 2026)

Stack: `docker-compose.yml` + `docker-compose.prod.yml` (stub AI, throwaway project `aicc-fuzz`, synthetic org admin), schema `GET /api/v1/openapi.json`,
check `not_a_server_error`, authenticated as a freshly signed-up synthetic org admin, 40 examples per operation.

| Run | Evidence | Result |
|---|---|---|
| 1, unauthenticated-ish, default limits | schemathesis-2026-12-20.txt | 38 failures: a malformed `Content-Type` (`;`) made the body parser's dependency throw a TypeError, answered 500 |
| 2, after the Content-Type guard, authenticated | (run in session) | 1 failure: `GET /jobs?search=%00` (MongoDB refuses a regex with a NUL byte) answered 500; a multipart request with no boundary answered 500 (multer) |
| 3, after the search and multipart fixes | schemathesis-2026-12-20-after-fixes.txt | 3087 cases generated, 3087 passed, 0 server errors |

Fixes (each with a test that failed first): `backend/test/contentTypeGuard.test.js`, `backend/test/jobSearch.test.js`.

What the final run does NOT cover: `DELETE /users/me` and `GET /users/me` were excluded (the fuzzer deleted its own account), so 65 of 67 operations were
tested; 10 operations still mostly answered 429 (a per-route limit, not the global tiers, which were raised for this throwaway stack with
`RATE_LIMIT_*_MAX`), and 20 operations mostly rejected the generated data with 400 (the spec's schemas are looser than the validators), so the logic behind
them is only partly exercised. Response coverage 39.6%. "0 x 5xx" means exactly: no server error on these 3087 generated requests, under these checks only.
