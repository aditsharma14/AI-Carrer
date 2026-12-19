# Quality plan: 89/90 to 97/98 (resumable)

Approved by the owner as a standing request (commit and push to main, rebase, linear history; CONTRIBUTING.md has no
conflicting rule). Progress is tracked in `progress.md`. After any restart: re-read `readme.md`, `CONTRIBUTING.md`,
this file, `progress.md` and `docs/OWNER-TASKS.md`, then continue from the first unticked box.

Starting point: main at 07c97c8. Baseline outputs: `docs/quality/before.md` and `docs/evidence/baseline/`.

## Hard rules (short form)
Failing test first; never weaken a test or lower a floor; free services only; keys only from env; synthetic data only;
tenant isolation, RBAC, masking and audit stay intact; no new suppressions without a reason and a TECHNICAL_DEBT entry;
every figure in a doc cites a saved output; owner-only steps go to `docs/OWNER-TASKS.md`.

## Phases and DONE criteria
| # | Phase | DONE when |
|---|---|---|
| 1 | Security and hygiene | gitleaks (full history), pip-audit, npm audit (all packages), Trivy (every image) really run, outputs saved, HIGH/CRITICAL fixed by upgrade; Security workflow green on main with a real run |
| 2 | Deploy-ready and live demo | prod compose overlay, arm64 CI build, backup+restore drill run; DEMO_MODE with guards, nightly reset, login buttons; privacy/terms, analytics (off), feedback widget, export/delete (tested), waitlist flag; OWNER-TASKS complete |
| 3 | AI quality | held-out injection detection improved and measured on a fresh second set, benign FP 0, OBS-A8/A9/A10 closed or pinned; evals on stub/ollama/groq; latency and cost measured; caching measured |
| 4 | Backend types and structure | `tsc --checkJs --strict` over backend/src at 0 errors; no file over 300 lines (size check in CI); mutation floors 90+ on security-relevant files |
| 5 | Top-level frontend | 5a-5k from the request: TypeScript strict, token design system with light/dark, kit, workshop, UX states, responsive, axe 0 in a real browser, visual regression, Lighthouse and Web Vitals gates, coverage 90/85, public pages, FRONTEND.md and ADRs |
| 6 | Gates | coverage gates, property tests, Schemathesis fuzz 0 x 5xx, mutation break 90 in CI |
| 7 | Operations | alerts + runbooks + SLOs, five drills with postmortems, email port tested through Mailpit |
| 8 | Docs and story | readme, docs index, link check in CI, after.md drafted |
| 9 | Fresh-session audit | `audit-prompt.md` written; STOP for the owner to run the audit (max 3 rounds) |
| 10 | Final report | `after.md` complete, everything green and pushed |

## Stop conditions
A required check red after 3 honest fix attempts; only owner-blocked work left; a hard rule would break; Phase 9 reached;
everything done.
