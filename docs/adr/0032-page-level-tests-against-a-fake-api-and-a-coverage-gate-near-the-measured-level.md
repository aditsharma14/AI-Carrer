# 0032. Most frontend coverage comes from page-level tests that run the real app against a fake API, and the coverage gate sits just under the measured level

Status: Accepted   ·   Date: 2026-12-20

## Context

Component tests with mocked hooks reached about 60% statement coverage and left the hooks, the API client, the router guards and the error handling mostly unrun. The tests that mocked a hook could not catch a wrong URL, a wrong response shape, or a page that never showed the error.

## Decision

1. **MSW (`msw/node`) answers HTTP; everything else is real.** `src/test/harness.jsx` renders the real providers, router and axios client; `src/test/msw.js` holds the fake API (flat error shape `{ code, message }`, lists as `{ items, nextCursor }`). A test says which endpoints answer what, then drives the page as a person would (labels, roles, text), never a test id or an implementation detail.
2. **Nine test files cover the journeys:** sign-in and sign-up, resumes, career (dashboard, job matching, skill gap, roadmap, learning), coach and mock interview, account, recruiter hiring, recruiter organization (analytics, screening, interview generator, team, settings).
3. **The gate sits just below the measured numbers and only goes up.** Measured 93.81 / 87.93 / 91.67 / 94.69 (statements, branches, functions, lines); the gate in `frontend/vite.config.js` is 93 / 87 / 91 / 94. The 90 / 85 target is exceeded.
4. **Tests wait generously:** `asyncUtilTimeout` is 4 s in `src/test/setup.js` because a coverage run on a busy machine took over the 1 s default.
5. **No test was skipped, weakened or deleted** to reach the numbers. The stubs jsdom needs (`matchMedia`, `IntersectionObserver`, `scrollIntoView`) live in `src/test/setup.js`.

## Consequences

The tests found real defects (the organization name field had no label tied to its input; the resume builder's remove buttons had no accessible name). They are slower than unit tests (the CI job "Frontend lint, test and build" took 1.3 minutes in run 50642096587, with coverage). They test behaviour through the same code paths as production, so a refactor that keeps behaviour does not break them. They do not prove the real API matches the fake one; the Playwright full-stack job and the OpenAPI parity test (`frontend/src/shared/lib/schemas/openapiParity.test.js`) cover that.

## Enforced by

- Commit subject: "frontend: page-level tests with a fake API (MSW) for the seeker and recruiter apps, coverage 93.8/87.9/91.7/94.7 with the gate raised to 93/87/91/94, browser journeys (5i) …"
- Tests: `frontend/src/test/*.integration.test.jsx` (9 files)
- The gate: `thresholds` in `frontend/vite.config.js`, run by `npm run test:coverage`
- Measurement: `docs/measurements/frontend-coverage-2026-12-20.json`

## Revisit when

The fake API drifts from the real one (generate the fake answers from `docs/openapi.json`), or the suite becomes too slow to run on every save.
