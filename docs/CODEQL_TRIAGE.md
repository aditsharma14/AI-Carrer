# CodeQL triage

Every open code-scanning alert on `main` was read (2026-12-22, 36 alerts: numbers 1 to 47 with gaps), and each is either **fixed** (with a test, where the fix changes behaviour) or a **false positive** with the reason below. The owner dismisses the false positives in the repository's Security tab, "Dismiss alert", reason "False positive" (or "Used in tests" for test files), pasting the sentence from the table. Dismissal is an owner-only step: it changes the repository's settings, which this work does not touch.

How to list what is still open: `gh api "repos/aditsharma14/AI-Carrer/code-scanning/alerts?state=open&per_page=100"`.

## Fixed

| Alerts | Rule | Where | What was wrong | Fix and test |
| --- | --- | --- | --- | --- |
| 32 (closed by the fix; CodeQL then raised 48 on the new line, see the false-positive table) | `js/remote-property-injection` | `backend/src/ai/runtime/redact.js::redactSecrets` | A real bug: the copy was built with `out[key] = ...`, so a parsed-JSON key named `__proto__` set the prototype of the copy and the key vanished from the trace | Keys are stored with `Object.defineProperty`. `backend/test/redactProto.test.js` failed first (the prototype was replaced), passes now |
| 46, 47 | `js/insecure-temporary-file` | `ops/drills/drills.js::start` | The drill logs were opened under a predictable name in the shared temp directory | One private folder per run from `fs.mkdtempSync`. Tooling only, no behaviour a test can observe beyond the drills themselves |
| 43 | `js/regex/missing-regexp-anchor` | `e2e/browser/visual.spec.js` (font route) | A URL matched with an unanchored regular expression | The route matches on the parsed `url.hostname` |
| 44, 45 | `js/regex/missing-regexp-anchor` | `frontend/src/seo.test.js` (self-hosted fonts test) | The same, on CSS and HTML text | The test extracts every absolute URL and compares the parsed host, which is a stricter check |
| 22 to 29 | `js/incomplete-url-substring-sanitization` | `backend/test/aiServiceParse.test.js`, `backend/test/aiServiceLlm.test.js` (`serviceCalls`, `toProviders`) | `url.startsWith('http://ai-service.test')` would also accept `http://ai-service.test.evil` | Compared with `new URL(url).origin === SERVICE` |

## False positives (dismiss, with this reason)

| Alerts | Rule | file::symbol | Reason to paste |
| --- | --- | --- | --- |
| 3, 5, 7, 9, 10, 21, 30, 33, 38, 39, 40, 41, 42 | `js/sql-injection` (a MongoDB filter, not SQL) | `backend/src/modules/*/*.repository.js`: `coaching.repository::findSkillGapReportByIdScoped`, `identity/organization.repository::updateById`, `jobs/job.repository::findByIdScoped`, `updateJob`, `list`, `matching/matching.repository::findByJobAndApplication`, `jobs/application.repository::findByJobAndCandidateScoped` and the list query, `agentRuns/agentRun.repository::create`, `audit/audit.repository::listByOrg`, `identity/membership.repository::findByOrgAndUser`, `interview/interview.repository::findSetByIdScoped`, `resumes/resume.repository::updateTitle` | The value reaches the filter only after the route's zod schema (`validate(...)`): ids are path parameters, which Express always delivers as strings, and Mongoose casts them to ObjectId against the schema; status and action values are `z.enum`; free text is `z.string()`; request bodies are parsed by `z.object`, which drops unknown keys, so no `$`-operator object can arrive. Express 5's default query parser (`simple`) never builds nested objects either. Every one of these queries also carries `orgId` from the verified token, never from the request |
| 48 | `js/remote-property-injection` | `backend/src/ai/runtime/redact.js::redactSecrets` (the `Object.defineProperty(out, key, ...)` line that fixed alert 32) | The key is user-controlled by design (it is a copy of a parsed object), and that is the safe way to write it: `defineProperty` creates an own data property, so a key named `__proto__` or `constructor` cannot reach a prototype, which the old `out[key] =` could. `backend/test/redactProto.test.js` proves it (prototype unchanged, `__proto__` kept as data, nothing polluted). CodeQL does not model `defineProperty` as a sanitizer |
| 20 | `js/missing-token-validation` | `backend/src/app.js` (`app.use(cookieParser())`) | The only cookie the API reads is the httpOnly refresh cookie, read in `identity.controller::refresh`. The three routes that act on it (`/auth/refresh`, `/auth/logout`, `/auth/logout-all`) go through `middleware/csrf.middleware::requireCustomHeader`, which requires `X-Requested-With`; a page on another origin cannot add that header without a CORS preflight, and the CORS allow-list refuses it. Every other route authenticates with the `Authorization` header, which a browser never attaches on its own. CodeQL does not recognise a custom-header check as CSRF protection |
| 36 | `js/http-to-file-access` | `backend/scripts/gameday.js::saveReports` | A developer tool run by hand against a local stack that holds synthetic data. What it writes is the run's own timings and status codes and, for a non-2xx answer, the error message the stack returned; the paths come from the person who starts the run (`GAMEDAY_REPORT_PATH`, `GAMEDAY_TIMELINE_PATH`) or default to two fixed files in `backend/`. No request or user can influence them |
| 14 to 19 | `js/missing-rate-limiting` | `backend/test/routePolicy.test.js` (the `routesOf` fixtures) | Test code: routes built on a scratch router to prove the route-policy checker reports them. They are never mounted in the app. The real routes are checked by the same test, which fails any authenticated route with no per-caller limiter |
| 1 | `js/cors-permissive-configuration` | `backend/test/checkDeployment.test.js::start` (`corsAny`) | Test code: a deliberately permissive server, so the deployment checker can be shown to detect it |

## Count

At the time of reading the two tables covered all 36 open alerts: fixed 22 to 29, 32, 43 to 47 (14); false positives 1, 3, 5, 7, 9, 10, 14 to 21, 30, 33, 36, 38 to 42 (22: `sql-injection` 3, 5, 7, 9, 10, 21, 30, 33, 38 to 42 = 13; CSRF 20; file access 36; rate limiting 14 to 19 = 6; CORS 1).

After the fixes were pushed CodeQL closed those 14 and raised one new alert (48, above), so 23 are open, all of them in the false-positive table.
