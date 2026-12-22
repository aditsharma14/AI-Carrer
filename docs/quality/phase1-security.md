# Phase 1: security and hygiene (run 2026-12-19/20)

All outputs are in `docs/evidence/security/`.

| Check | Result | Output |
|---|---|---|
| gitleaks v8.21.2, full history (456 commits) | 17 findings, all `generic-api-key` in six test files and goldens; values read by hand, made up. Fingerprinted one by one in `.gitleaksignore` (commit:file:rule:line), so a real key anywhere else still fails. Re-scan: no leaks | `gitleaks.txt`, `gitleaks-after-ignore.txt`  Only true for the pinned version: a newer gitleaks image found 1 more (a synthetic password in ci.yml, docs/audit/round-1/F-gitleaks.txt; docs/KNOWN_LIMITATIONS.md item 6). |
| pip-audit, all three requirements files | No known vulnerabilities | `pip-audit-all.txt` |
| npm audit, root | was 1 high + 1 critical (concurrently, shell-quote); 0 after `npm audit fix` | `npm-audit-root.txt`, `npm-audit-root-after.txt` |
| npm audit, frontend | was 1 critical (cross-spawn), 1 moderate, 1 low; 0 after `npm audit fix`; audit baseline lowered to 0 | `npm-audit-frontend.txt`, `npm-audit-frontend-after.txt` |
| npm audit, backend | 10 moderate, 0 high, 0 critical; recorded as an observation (needs a major mongoose bump) | `npm-audit-backend-after.txt` |
| npm audit, e2e | 0 | `npm-audit-e2e-after.txt` |
| Trivy, api / worker (before) | 10 HIGH+1 CRITICAL in Debian packages and 35 in npm's own bundled dependencies | `trivy-ai-carrer-api.txt`, `trivy-ai-carrer-worker.txt` |
| Trivy, web (before) | 33 (1 critical), all fixable by `apk upgrade` | `trivy-ai-carrer-web.txt` |
| Trivy, ai-service (before) | 81 (9 critical) on a Debian 12.9 base | `trivy-ai-carrer-ai-service.txt` |
| Trivy, after the Dockerfile changes | api, worker, web, ai-service, single: 0 HIGH, 0 CRITICAL | `trivy-after-*.txt` |
| mongo:7, redis:7-alpine | not ours to fix; reported, see TECHNICAL_DEBT observation SEC-A2 | `trivy-after-mongo_7.txt`, `trivy-after-redis_7-alpine.txt` |
| e2e on the hardened images | 2 passed | `e2e-on-hardened-images.txt` |
| `npm run verify` before the push | PASSED (6 stages) | `verify-before-push.txt` |

## What changed in the images, and why
Upgrading the Debian packages was not enough: bookworm and trixie both list HIGH advisories as "no fix published" (dpkg, gzip,
util-linux, ncurses, perl-base, sqlite). So the fix is to ship fewer packages:
- **api, worker, single**: the runtime stage is `gcr.io/distroless/nodejs22-debian13:nonroot` (no shell, no apt, no perl). The npm bundled in the
  Node image is gone with it. `ENTRYPOINT []` plus `PATH` keeps `node src/worker.js` working in compose.
- **ai-service**: `python:3.13.18-alpine` with `apk upgrade` (every Alpine finding had a fix), pip removed from the runtime venv
  (it vendored the vulnerable urllib3 and msgpack).
- **web**: `apk upgrade` on the nginx-unprivileged base.
- CI steps that used `sh` or `id` inside the Node images now use `node` for the same assertions (non-root, read-only root, `/app` not writable).

## Not done
- The Security workflow has not yet had a green run on GitHub: the file changed in this commit and the run id is recorded in
  `progress.md` once it exists.
