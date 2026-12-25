# Progress: master plan (see PLAN-MASTER.md)

Started 2026-12-25 at HEAD 10634d6. Usage at start: not readable from here (no usage meter in this session); budget is tracked by amount of work, see the final report.

| Item | Status | Commit / evidence | Next |
|---|---|---|---|
| 1 links outlive password/email change | done | c2edc7e | |
| 2 credential table | done | b0a4f17, 9a99af3 (CI 51662859860 green) | |
| takeover race (credentialVersion) | done | dfac28f; `credentialVersion.test.js` 12 tests, red before / green after | CI read pending |
| accountToken.repository cleanup | done | f1c51a5 | |
| 3 NEW-1 last organization on the server | done | active memberships only, saved inside the acceptance transaction; `lastOrganization.test.js` | |
| 3 OBS-N1 Back guard | done | one history entry, removed when clean/saved; `e2e/browser/backGuard.spec.js` (Chromium) | Firefox not run |
| 3 NEW-2 resumes for company roles | done | `resumesForCompanyRoles.test.jsx` | |
| 3 NEW-3 Feedback at 360 px | done | `tables.spec.js`, `keyboard.spec.js` (Enter on the account menu, Escape returns focus) | |
| 3 NEW-4 | decided, not built | reason below | |
| 11 mutation: identity | done for the 3 files | run 51777566460: accountToken.service 93.94, credentials 95.45, emailChange.service 97.47; floors 92/93/95; the 7 survivors are listed with the reason (`docs/evidence/mutation/identity-survivors.txt`) | session, login, invitation and removal code not yet in a mutation group |
| 12 random histories | done | accounts: `randomHistories.test.js`; organizations (refresh, sign out everywhere, invitations, acceptance, role change, removal, demotion, account deletion, two administrators forced to overlap): `randomOrgHistories.test.js`; 3,000 steps of each in 10 parts: `docs/evidence/quality/random-histories-3000-steps.txt`; two guards removed, caught on 3 of 3 seeds each: `random-org-guard-actor-lock-removed.txt`, `random-org-guard-last-admin-removed.txt` | |
| 5 types | started | `scripts/any-ratchet.js`, `any-baseline.json`, `test/anyRatchet.test.js`: 2692 -> 2652; none left in auth, tenant, rbac, policy, credentials (no casts) | identity 286 and middleware 57 `any` remain, then jobs, matching, resumes, AI client |
| 6 audit/phase/ticket references | done in backend/src (74 lines) and frontend/src (36) | comments only | tests and docs still name tickets |
| 4 lines over 140 characters | not started | 865 lines in 234 files (backend 780, frontend 85) | one folder per commit, then a max-len rule per cleaned folder |
| sign-in blocks the API | done | native bcrypt behind `passwordHash.js`, 3 at once, 24 waiting then 503 BUSY with Retry-After; 15 sign-ins: other requests 1,431 ms -> 3 ms median (`docs/evidence/quality/hash-bench.txt`) | |
| Trivy | one expiring exception | `.trivyignore.yaml`, CVE-2026-146838, expires 2027-01-08 (`docs/evidence/security/trivy-exception.txt`) | |
| drafts.test.jsx timeout | fixed, no timeout raised | the lazy pages load in `beforeAll` | |
| Back guard in Firefox | done | 3 of 3 pass, also in CI | |
| 21 deployment | prepared, not deployed | `scripts/smoke-deployment.js` (+ integration test), OWNER-TASKS steps 9-11 | |

## Decisions
- **NEW-4 (an invitation to an already-registered address cannot be previewed until the person confirms their email): kept as it is, not built.** An invitation names the organization that sent it, the role offered and who sent it. Anyone can register an account with someone else's address, and until the mailbox is proven that account is not that person's; showing the invitation to it would tell a stranger which organizations are trying to hire or onboard the address owner, and it could be accepted by the wrong person (acceptance is already refused for the same reason, `orgInvite.service.accept`). The cost of the rule is one extra click for the real owner (the Invitations page says why and offers the verification mail). A preview limited to "an organization invited you" would be small to build but would still confirm that the address has pending business, so it was not built.

## State at the end of this session
Main green at CI run 51824221943 (commit dedfba0). Nothing uncommitted. Done after the gaps were reproduced on 7a94586: (1) a successful reset clears that address for the account; (2) sign-up 200 per address, failures counted apart; (3) the start-up refresh shows reconnecting unless 401 (real browser: reconnect.spec.js); (4) one counter per kind of email link, failures only; (5) login counts only 401, malformed requests have their own limit; (6) docs/PUBLIC-ROUTE-LIMITS.md is generated from backend/public-route-limits.json, a test fails for a public route with no row, and 100 honest people per route are tested (publicRouteHonest). Also: the address ceiling went from 600 to 3000 a minute (a campus of 100 reaches 600), ADR 0045 updated. Next, in this order: mutation group for session, login, invitation and removal code; image rollback rehearsal; any types in identity (about 286) and middleware (about 57); lines over 140 characters last, with a formatter.
