# Before (baseline at 07c97c8, measured 2026-12-19 on Windows 11, Node 24)

Every figure cites a saved output. Nothing here is estimated.

| Gate | Result | Output |
|---|---|---|
| Backend lint | 0 errors | `docs/evidence/baseline/backend-lint.txt` |
| Backend strict types (ratchet) | 121 files in program, 57 clean, 1296 errors in 64 files | `docs/evidence/baseline/backend-typecheck.txt` |
| Backend unit tests + coverage | first run: 1418 passed, 1 failed (see below). After making that test hermetic: 141 files, 1419 tests passed | `docs/evidence/baseline/backend-test-coverage.txt`, `docs/evidence/baseline/backend-test-coverage-after-env-test-fix.txt` |
| Backend coverage (all src) | lines 75.3, branches 74.48, functions 62.85, statements 74.62 (percent) | `docs/evidence/baseline/backend-coverage-summary.txt` |
| Backend middleware lines | 97.42 (264/271); the `services` group did not match the path pattern used, so it is not measured here | `docs/evidence/baseline/backend-coverage-summary.txt` |
| Frontend lint | 0 errors, 1 warning (in the generated `coverage/` folder) | `docs/evidence/baseline/frontend-lint.txt` |
| Frontend format:check | FAILS: 105 files flagged on this Windows checkout (see note) | `docs/evidence/baseline/frontend-format.txt` |
| Frontend tests + coverage | 26 files, 217 passed, 12 skipped; statements 59.92, branches 59.59, functions 44.77, lines 63.68 | `docs/evidence/baseline/frontend-test-coverage.txt` |
| Frontend build + bundle budget | passes: entry 125.2 kB gzip (budget 135), largest other chunk 105.2 (112), total JS 373.3 (400) | `docs/evidence/baseline/frontend-build.txt`, `docs/evidence/baseline/frontend-bundle.txt` |
| ai_service tests | 555 passed, 1 skipped, 1 deselected | `docs/evidence/baseline/ai-pytest.txt` |
| Files over 300 lines (backend/src, ai_service/src) | 8 files, largest 518 | `docs/evidence/baseline/files-over-300-lines.txt` |
| npm audit (production, backend) | 4 moderate | `docs/evidence/baseline/backend-audit.txt` |
| npm audit (whole tree, before fixes) | root: 1 high + 1 critical (dev: concurrently/shell-quote); frontend: 1 critical (cross-spawn) + 1 moderate + 1 low; backend: 10 moderate; e2e: 0 | `docs/evidence/security/npm-audit-*.txt` (without the `-after` suffix) |
| pip-audit (requirements.txt) | No known vulnerabilities | `docs/evidence/baseline/ai-pip-audit.txt` |
| gitleaks, full history (456 commits) | 17 findings, all in test fixtures or goldens (values read by hand, made up) | `docs/evidence/security/gitleaks.txt` |
| Mutation testing | not re-run locally; last scheduled CI run is green (Mutation testing, run 50462883249) | `gh run list` |
| axe in a real browser | none exists yet | n/a |
| Lighthouse / Web Vitals | none exists yet | n/a |
| Visual regression | none exists yet | n/a |

## Notes found while measuring
1. `backend/test/envSchema.test.js` ("the process refuses to boot ...") failed on a developer machine that has a
   `backend/.env`: the spawned server loaded it through dotenv, so `CLIENT_ORIGIN` was already set and the asserted
   message never appeared. CI has no `.env`, so CI hid it. Fixed in commit "test: boot-refusal test no longer reads a
   developer .env". The failing output is kept in `backend-test-coverage.txt` as evidence.
2. `frontend format:check` flags 105 files here. This checkout has `core.autocrlf=true`, so working files are CRLF; the
   check is meant for LF. It is a Windows checkout effect, not a repo-content finding. CI (Linux) is the authority.
3. `backend/package-lock.json` shows as modified before this run started. It has no content change
   (`docs/evidence/baseline/lockfile-diff.txt`: line endings only). Left untouched and unstaged.
