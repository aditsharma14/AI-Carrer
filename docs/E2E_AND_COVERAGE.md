# End-to-end tests and coverage gates

## End-to-end tests (Playwright)

`e2e/` is its own small package (its one dependency is `@playwright/test`), so neither the API nor the web app gains a dependency. The specs drive Chromium against the whole stack from `docker compose` (web 8080, API 4000, worker, MongoDB, Redis) on the **stub AI provider**: no key, no network, canned answers. Everything is synthetic: the resume is `r001` and the job `j01` from `backend/eval/data`, turned into a PDF at test time by `tests/support.js` (no binary is committed).

| Spec | Steps (all in the browser unless marked) |
|---|---|
| `seeker.spec.js` | **REMOVED 2026-12-07, unproven (TD-47).** Failed in CI at the coach step; being restored. Intended steps: (API) a hiring account opens a job; sign up as a job seeker; upload the PDF; wait for the worker to parse it (status "parsed"); the open job appears under Job Matching; ask the coach "Save my goal: ..."; approve the goal; the coach confirms |
| `recruiter.spec.js` | Sign up as a hiring account; create a job in the form; (API, marked in the spec) open the draft and let a candidate sign up, upload the synthetic resume and apply; run candidate matching and wait for "Matching complete"; the candidate is in the ranked list |

Run locally against a running stack: `cd e2e && npm ci && npx playwright install chromium && npx playwright test` (set `E2E_WEB_URL` and `E2E_API_URL` if the ports differ). CI job **End-to-end (Playwright)**: starts `mongo redis api worker web` (not the Python service), waits for readiness, runs both specs with workers 1 and at most one retry, and uploads `test-results` (a trace per failed attempt, plus screenshots) and the HTML report on failure.

### A defect the first CI run found (fixed in application code)

The first run of the recruiter spec ended on the login page and the seeker spec's first API call got `429`. The API log showed **20 `POST /auth/refresh` calls (all 401) in one second** from one anonymous page load. Cause: `authApi.refresh()` goes through `axiosClient`, and its response interceptor treated the 401 as an expired session: refresh again (401), then `window.location.assign('/login')`, a full reload, which refreshes again, and so on until the auth rate limit (20 per 15 minutes) answered 429. Every logged-out visitor looped through `/login`, and the 429s then blocked login and signup from that address for 15 minutes. Fix (`frontend/src/shared/api/axiosClient.js`): a 401 from `/auth/refresh`, `login`, `signup`, `forgot-password`, `reset-password` and `verify-email` is returned as an error instead of starting a refresh and a redirect. Proof: `axiosClient.test.js` (six cases fail without the fix, three cases keep the old behaviour for ordinary requests).

### Two things the specs had to work around (found while writing them)

1. **The stub coach never proposed a write.** `careerCoachService.mockReply` always returned no tool call, so under the stub the approval flow could not be reached. A narrow stub-only rule was added (`careerCoach.service.js`, `careerCoachAgent.js`): a message of the form `Save my goal: <title>` makes the stub propose `saveGoal`, and after the approved write it replies "Done. I saved that goal." It mirrors the learning agent's stub, touches no real provider, and is covered by `test/coachStub.test.js`.
2. **No screen opens a draft job.** The job form always saves status `draft`, and the seeker feed and applying need `open`. The recruiter spec opens the job with one `PATCH /jobs/:id` (marked in the spec). That is a product gap, not a test shortcut to hide; it is listed in the register of debt (TD-46).

## Coverage gates

`npm run test:coverage` in `backend/` and `frontend/` (provider `@vitest/coverage-v8`, a dev dependency of each, version-matched to its vitest: vitest ships no provider). Reports: text summary, `json-summary`, `lcov`, uploaded by CI as artifacts. The gate is a vitest `thresholds` block set just below the numbers measured on 2026-12-07; it fails the run when coverage falls. Raise it when the numbers rise; never lower it to make a change pass.

| | Statements | Branches | Functions | Lines |
|---|---|---|---|---|
| Backend measured (unit suite, 771 tests) | 67.75% | 65.73% | 53.25% | 68.65% |
| Backend gate | 67 | 65 | 52 | 68 |
| Frontend measured (114 tests) | 32.58% | 30.92% | 23.61% | 34.47% |
| Frontend gate | 32 | 30 | 23 | 34 |

The first frontend measurement was 29.89 / 29.33 / 21.94 / 31.51 (105 tests) and the gate was first set to 29 / 29 / 21 / 31; it rose when the `axiosClient` tests below were added.

What the numbers are not: the backend figure is the fast unit suite only. The integration tests (real MongoDB and Redis, three modes) run through another config and are **not** included, so code that only they reach (repositories, transactions, the account lifecycle) shows as uncovered here. The frontend figure is low because most pages have no component test (TD-20). The backend coverage run uses `--testTimeout=30000` because two zip-bomb tests in `docxLimits.test.js` exceed the 5 s default under v8 instrumentation; the normal `npm test` is unchanged.
