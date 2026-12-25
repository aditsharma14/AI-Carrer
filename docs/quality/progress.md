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
| 11 mutation: identity | job added, first run pending | `stryker.identity.config.json`, CI run 51736331749 (Stryker crashes locally) | read the scores, kill survivors, set floors from the achieved scores |
| 12 random histories | done (short run) | `randomHistories.test.js`; fix removed -> 3 of 3 seeds fail (`docs/evidence/quality/random-histories-catches-takeover.txt`) | the 3,000-step run (`RANDOM_HISTORY_STEPS=3000`) not yet done; org-admin invariants not in the model yet |
| 5 types, 4 and 6, rest | not started | | |

## Decisions
- **NEW-4 (an invitation to an already-registered address cannot be previewed until the person confirms their email): kept as it is, not built.** An invitation names the organization that sent it, the role offered and who sent it. Anyone can register an account with someone else's address, and until the mailbox is proven that account is not that person's; showing the invitation to it would tell a stranger which organizations are trying to hire or onboard the address owner, and it could be accepted by the wrong person (acceptance is already refused for the same reason, `orgInvite.service.accept`). The cost of the rule is one extra click for the real owner (the Invitations page says why and offers the verification mail). A preview limited to "an organization invited you" would be small to build but would still confirm that the address has pending business, so it was not built.
