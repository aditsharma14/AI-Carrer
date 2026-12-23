# End-to-end tests and coverage gates

## End-to-end tests (Playwright)

`e2e/` is its own small package (its one dependency is `@playwright/test`), so neither the API nor the web app gains a dependency. The specs drive Chromium against the whole stack from `docker compose` (web 8080, API 4000, worker, MongoDB, Redis) on the **stub AI provider**: no key, no network, canned answers. Everything is synthetic: the resume is `r001` and the job `j01` from `backend/eval/data`, turned into a PDF at test time by `tests/support.js` (no binary is committed).

| Spec | Steps (all in the browser unless marked) |
|---|---|
| `seeker.spec.js` | (API) a hiring account opens a job; sign up as a job seeker; upload the PDF; wait for the worker to parse it (status "parsed"); the open job appears under Job Matching; ask the coach "Save my goal: ..."; approve the goal; the coach confirms |
| `recruiter.spec.js` | Sign up as a hiring account; create and publish a job in the form; (API, marked in the spec) let a candidate sign up, upload the synthetic resume and apply; run candidate matching and wait for "Matching complete"; the candidate is in the ranked list |
| `journeys.spec.js`, journey 1 | Two browsers, no API step except waiting for the parse. A recruiter signs up and publishes a job; a seeker signs up, uploads the PDF, finds the job under Job Matching and applies; the recruiter runs matching, finds the candidate and moves the application to Screening; the seeker opens My applications and sees the new status in the history |
| `journeys.spec.js`, journey 2 | Two browsers. An administrator signs up and invites a teammate (who already has an account) on the Team page; the teammate opens the confirmation link from the email, sees the invitation, accepts it, switches to the new workspace from the menu and sees the team there |
| `lifecycle.spec.js`, bell and withdrawal | Two browsers. A seeker applies on screen; the application is moved to Screening (through the API: it is not the subject); the seeker's bell shows "Your application to ... is now Screening."; the seeker withdraws it from My applications after a confirmation and the history shows Withdrawn |
| `lifecycle.spec.js`, closing a job | Two browsers. A seeker finds an open job under Job Matching; the recruiter closes it on the job page after a confirmation; the seeker no longer finds it |
| `lifecycle.spec.js`, invitation link and role change | Two browsers. An administrator invites an address with no account on the Team page; the person opens the link from the email (read from Mailpit, docker-compose.e2e.yml), signs up through it, is in the organization without accepting, and the administrator changes their role on the Team page; the person sees the new role |

Run locally against a running stack: `cd e2e && npm ci && npx playwright install chromium && npx playwright test` (set `E2E_WEB_URL` and `E2E_API_URL` if the ports differ). CI job **End-to-end (Playwright)**: starts `mongo redis mailpit api worker web` (not the Python service; `docker-compose.e2e.yml` adds Mailpit, a real SMTP server whose HTTP API the specs read to open the link a person would be e-mailed, and `backend/.env` sets the outbox relay to 2 s so a notification does not make a journey wait a minute), waits for readiness, runs all three specs with workers 1 and at most one retry, and uploads `test-results` (a trace per failed attempt, plus screenshots) and the HTML report on failure.

### A defect the first CI run found (fixed in application code)

The first run of the recruiter spec ended on the login page and the seeker spec's first API call got `429`. The API log showed **20 `POST /auth/refresh` calls (all 401) in one second** from one anonymous page load. Cause: `authApi.refresh()` goes through `axiosClient`, and its response interceptor treated the 401 as an expired session: refresh again (401), then `window.location.assign('/login')`, a full reload, which refreshes again, and so on until the auth rate limit (20 per 15 minutes) answered 429. Every logged-out visitor looped through `/login`, and the 429s then blocked login and signup from that address for 15 minutes. Fix (`frontend/src/shared/api/axiosClient.js`): a 401 from `/auth/refresh`, `login`, `signup`, `forgot-password`, `reset-password` and `verify-email` is returned as an error instead of starting a refresh and a redirect. Proof: `axiosClient.test.js` (six cases fail without the fix, three cases keep the old behaviour for ordinary requests).

### The seeker spec's first failure (cause and fix, 2026-12-07)

Run 47790198364: the coach page showed an empty conversation after "Save my goal" was sent. The trace showed the chat request **was** sent and answered `200` with `pendingRun` (the stub did propose the goal); the page then went blank and came back fresh (no navigation request, no page error). Reproduced against the production build and the real API, the failing flow is "click Career Coach, then type and send at once"; typing after loading `/app/coach` directly, or after the page transition has finished, works. Cause: the layout's page transition (TD-49) drops the first copy of the page, and its state, when the animation ends. First fix, in the spec: `settled(page)` waited for `document.getAnimations()` to be empty before typing. On 2026-12-08 the layout was fixed instead (TD-49: no path key, no remount, the fade kept; `DashboardLayout.test.jsx` fails without it), CI was green with `settled()` still in place, and then `settled()` was removed and CI stayed green (run 47983089782). Local proof of the coach step (the resume upload needs Redis and the worker, which were not available): sending immediately failed 2 of 2, after `settled` it passed 3 of 3.

### Stub provider and the coach goal

The centralized `careerCoach.v2` stub fixture proposes the coach's `saveGoal` tool for a message of the form "Save my goal: X", with the agent passing the tool result back so the reply after approval is "Done. I saved that goal." This exists **only** so the approve-or-reject flow can be reached without a model key; no real provider is affected, and any other message keeps the canned reply. ([ADR 0015](adr/0015-account-lifecycle.md) does not cover it; the coach approval flow is ADR 0013, group 2c.)

### Two things the specs had to work around (found while writing them)

1. **The stub coach never proposed a write.** The centralized `careerCoach.v2` stub fixture recognizes a message of the form `Save my goal: <title>` and proposes `saveGoal`; after the approved write it replies "Done. I saved that goal." It touches no real provider and is covered by `test/coachStub.test.js`.
2. **No screen opened a draft job (TD-46, closed).** The job form used to save only `draft`, and the seeker feed and applying need `open`, so the recruiter spec opened the job with one `PATCH /jobs/:id`. The form now has "Publish" and the job page has publish, close and reopen (ADR 0036); the PATCH is gone from the spec and `journeys.spec.js` runs the whole path in two browsers. Green in CI run [51425494669](https://github.com/aditsharma14/AI-Carrer/actions/runs/51425494669).

## Coverage gates

`npm run test:coverage` in `backend/` and `frontend/` (provider `@vitest/coverage-v8`, a dev dependency of each, version-matched to its vitest: vitest ships no provider). Reports: text summary, `json-summary`, `lcov`, uploaded by CI as artifacts. The gate is a vitest `thresholds` block set just below the numbers measured on 2026-12-07; it fails the run when coverage falls. Raise it when the numbers rise; never lower it to make a change pass.

| | Statements | Branches | Functions | Lines |
|---|---|---|---|---|
| Backend measured (unit suite, 771 tests) | 67.75% | 65.73% | 53.25% | 68.65% |
| Backend gate | 67 | 65 | 52 | 68 |
| Frontend measured (114 tests) | 32.58% | 30.92% | 23.61% | 34.47% |
| Frontend gate | 32 | 30 | 23 | 34 |

The first frontend measurement was 29.89 / 29.33 / 21.94 / 31.51 (105 tests) and the gate was first set to 29 / 29 / 21 / 31; it rose when the `axiosClient` tests below were added.

What the numbers are not: the backend figure is the fast unit suite only. The integration tests (real MongoDB and Redis, three modes) run through another config and are **not** included, so code that only they reach (repositories, transactions, the account lifecycle) shows as uncovered here. The frontend figures are a **floor, not a target**: they only stop the numbers from falling (TD-48 asks for a real target as the main pages get tests). The frontend figure is low because most pages have no component test (TD-20). The backend coverage run uses `--testTimeout=30000` because two zip-bomb tests in `docxLimits.test.js` exceed the 5 s default under v8 instrumentation; the normal `npm test` is unchanged.
