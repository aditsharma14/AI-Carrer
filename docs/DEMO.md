# The public demo

A demo is a normal deployment with `DEMO_MODE=true`. Visitors click "Try as a recruiter" or "Try as a job seeker" on the login page and are signed in to a seeded, synthetic account with no sign-up and no password. Everything is erased and re-seeded every night.

## What it does

| Part | Where | Behaviour |
| --- | --- | --- |
| Accounts | `backend/src/modules/demo/demoData.js` | Two invented people at the reserved `.invalid` domain (`recruiter@demo.invalid`, `seeker@demo.invalid`), each in their own organization. The recruiter starts with four open jobs. No real person, no real address. |
| One-click sign-in | `GET /api/v1/demo/accounts`, `POST /api/v1/demo/login` | Lists the buttons (label, role, description; no emails) and opens a session for a named account. Both answer 404 unless `DEMO_MODE=true`. The sign-in is audited as `demo.login`. |
| Guard | `demoGuard.middleware.js` | Refused with `403 DEMO_MODE`: sign-up, password reset and change, profile and email change, account export and deletion, sign out everywhere, organization settings, invites and member removal. Reading and ordinary product use are open. A no-op when demo mode is off. |
| Nightly reset | `demoScheduler.js` (started by the worker) | Once per UTC day at `DEMO_RESET_HOUR_UTC` (default 3), on one instance (a Redis claim). It erases both accounts through the same account-erasure path a real "delete my account" uses (resumes, versions, vectors, uploaded resume files, AI jobs, sessions, the organization), then seeds fresh ones. |
| Manual | `npm run demo:seed`, `npm run demo:reset` (in `backend/`) | Seed what is missing, or erase and re-seed now. |
| Sign-up form | frontend build flag `VITE_SIGNUP_CLOSED=true` | Replaces the sign-up form with a notice that points to the demo. The server refuses sign-up in demo mode regardless. |

## Configuration

Backend (`backend/.env.example` lists them):

- `DEMO_MODE=true`
- `DEMO_PASSWORD`: 12 or more characters, set only in the environment. The server refuses to start in demo mode without it. It is the password the seeded accounts get and the re-authentication the reset presents to account erasure; no visitor ever types or sees it.
- `DEMO_RESET_HOUR_UTC` (optional, 0 to 23, default 3)

Frontend build: `VITE_SIGNUP_CLOSED=true` (this also tells the login page to look for the one-click demo accounts; `VITE_DEMO_MODE=true` does the same without closing sign-up; any other build never asks the server for them), optionally `VITE_CONTACT_EMAIL` (shown on the privacy page), `VITE_ANALYTICS_SRC` and `VITE_ANALYTICS_DOMAIN` (analytics are off unless a source is set; Do Not Track is respected; see [the privacy page](../frontend/src/features/public/PrivacyPage.jsx)).

## How it is tested

- `backend/test/demoEnv.test.js`: the configuration refuses to start half-set.
- `backend/test/demoGuard.test.js`: every blocked route, the lookalike routes that must stay open, trailing slash and method case.
- `backend/test/demoService.test.js`: seeding is idempotent, reset goes through account erasure with the demo password, unknown keys are 404, nothing returned carries a password or hash.
- `backend/test/demoScheduler.test.js`: once per day, one instance, off when demo mode is off, a failing reset does not stop the worker.
- `backend/test/demoRoutes.test.js`: the routes over HTTP, the cookie is HTTP-only, the refresh token stays out of the body.
- `backend/test/integration/demo.test.js` (runs in CI against MongoDB and Redis): seed twice, sign-in, the guard on real routes, reset erases uploaded resume files and sessions, and the demo recruiter cannot read another tenant's jobs.
- `frontend/src/features/auth/DemoLoginButtons.test.jsx` and `SignupClosed.test.jsx`.

## Limits, stated plainly

- Visitors share two accounts, so they see each other's changes until the next reset. That is the cost of "no sign-up".
- The integration test has not been run on the author's machine (it needs MongoDB, which needs Docker there); it runs in CI.
- Real-model answers need a provider key on the server; without one the demo runs on the built-in stub, which returns deterministic sample answers.
