# Progress (tick each box with its commit subject)

## Step 0
- [x] plan.md, progress.md, OWNER-TASKS.md written
- [x] before.md with baseline outputs under docs/evidence/baseline/ (docs: quality plan, progress, owner tasks and the measured baseline)
- [x] boot-refusal test made hermetic (test: boot-refusal test no longer reads a developer .env)

## Phase 1: security and hygiene
- [x] gitleaks full history run, output saved (security: gitleaks run over full history; 17 synthetic fixtures fingerprinted, 0 leaks after, with gitleaks v8.21.2. Only true for the pinned version: a newer gitleaks image found 1 more (a synthetic password in ci.yml, docs/audit/round-1/F-gitleaks.txt; docs/KNOWN_LIMITATIONS.md item 6).)
- [x] pip-audit over all three requirements files, no known vulnerabilities (security: ...)
- [x] npm audit (backend, frontend, e2e, root) run, output saved; high/critical fixed in root and frontend by upgrade; backend has 11 moderate (mongodb/mongoose, bullmq/semver, qs, minimatch) that need a breaking major, recorded not ignored
- [x] Trivy on every image; api, worker, single, web, ai-service now 0 HIGH / 0 CRITICAL (security: images rebuilt on distroless Node and Alpine Python, OS packages upgraded; mongo and redis third-party findings recorded as SEC-A2)
- [x] Security workflow green on main: run 50528284568 (gitleaks, npm-audit, trivy, pip-audit all success); CodeQL 50528284645 success; CI 50526723302 success on the image change (ci: pip-audit job runs from ai_service on Python 3.13)

## Phase 2: deploy-ready and live demo (parts marked 'needs Docker' wait for the owner's go-ahead)
- [x] prod compose overlay + Caddy booted locally (docs/evidence/phase2-prod-overlay-boot.txt); arm64 build + overlay validity added to the CI docker job (result pending CI)
- [x] backup + restore drill run on real MongoDB (docs/evidence/backup-restore-drill-2026-12-20.txt: 26 collections, 16 documents, integrity ok, 30 smoke checks passed)
- [x] DEMO_MODE (seed, guard, nightly reset via account erasure, login buttons; docs/DEMO.md; unit + HTTP tests pass here, integration test runs in CI because it needs MongoDB = Docker)
- [x] privacy/terms pages, analytics off + Do Not Track, feedback widget + API (stored, exported, erased), export/delete already existed and covers resume files, closed-sign-ups notice (a real waitlist needs an owner decision, see OWNER-TASKS)
- [~] OWNER-TASKS for Phase 2 (demo configuration written; VM/domain/uptime steps wait for the Docker items)

## Phase 3: AI quality
- [x] injection detection improved (second pass: families, 5 languages, obfuscation variants; Python port generated from JS patterns; set 2 frozen first: 1/30 -> 29/30, set 1 3/20 -> 9/20, benign 0 FP; same-author caveat in TECHNICAL_DEBT OBS-A10; blind third set owed to audit) Blind result (independent audit, 30 attacks written without reading the rules): **5 of 30** detected, 3 of 30 benign falsely flagged (docs/audit/round-1/D-injection.txt, docs/PROMPT_INJECTION_MEASUREMENT.md); not re-measured after the later fixes.
- [x] evals: stub gate runs in CI and passes; weekly real-model workflow added (skips without keys); groq needs owner keys (OWNER-TASKS), ollama measured on the host (small samples, docs/quality/phase3-ai.md)
- [~] caching measured (80.7% hit rate on a stated-assumption workload, docs/measurements/cache-2026-12-19-stub.json); real latency + cost need a provider key (owner) - see docs/quality/phase3-ai.md

## Phase 4: backend types and structure
- [x] strict checkJs over backend/src to 0 errors (297 of 297 files clean, ratchet baseline empty; docs/TYPECHECK.md)
- [x] no file over 300 lines + CI size check (ADR 0027; `node ops/health/file-size.js` is its own CI step and a unit test)
- [x] mutation floors 90+ on security-relevant files (run 50532484281: rateLimit 100, tenantScope 100, memoryStore 100, fusion 96.3; floors raised)

## Phase 5: frontend (5a-5k)
- [x] 5a (owner: JS/JSX only, no .ts/.tsx) `// @ts-check`-style strict tsc over all of frontend/src, folder by folder to 0 errors (CI step `npm run typecheck`, ratchet `frontend/typecheck-baseline.json`); PLUS openapi.json -> JSDoc typedefs; PLUS Zod parity + OpenAPI contract tests.
  - [x] 5a part 1: strict checkJs over all of frontend/src at 0 errors (175 of 175 files, ratchet baseline empty, CI step `npm run typecheck`, `format:check` CI step added; counts by folder in docs/evidence/frontend-typecheck-5a-2026-12-20.txt)
  - [x] 5a part 2: JSDoc typedefs generated from docs/openapi.json (`backend/scripts/gen-api-types.js` -> `frontend/src/shared/api/apiTypes.js`, drift test `backend/test/apiTypes.test.js`, used in the auth and jobs api modules); Zod parity test `frontend/src/shared/lib/schemas/openapiParity.test.js` (10 form schemas against the request bodies; it found 4 real gaps, fixed: signup organization name max 160, job title 2 to 120, job description 20 to 8000, resume title max 160); OpenAPI contract tests are `backend/test/apiContract.test.js` (breaking-change detector, a valid sample accepted and a missing required field refused for every operation) and `backend/test/uiApiContract.test.js` (every frontend API call has a backend route). Limit: the spec describes request bodies only, response bodies are not in it.
  - Ratchet wired (frontend script, ops/dev/verify.js, ci.yml). Baseline 930 errors in 175 files; 628 after component prop typing; 0 at the end of part 1.
- [x] 5b tokens + light/dark + kit (tokens.css, generated dark theme + toggle + no-flash init, Radix dialog/menu/tooltip, zod/mini; entry 126.8 to 105.8 kB gzip, budget lowered 135 to 110; ADR 0029)
- [x] 5c workshop (Ladle: `npm run workshop`, `workshop:build` in CI; stories for Button, Badge, Card, Input, states, dialog, menu, tooltip, theme switch; every story rendered and axe-checked by `src/stories.test.jsx`)
- [x] 5d UX states, palette, shortcuts, reduced motion (command palette Ctrl+K, ? shortcuts and g-then-number jumps; skip link and focus on page change; mobile menu as Radix dialog; MotionConfig reducedMotion; tests for each)
- [x] 5e responsive checks (Playwright against vite preview, API answered by the test: 8 public and 11 signed-in pages at 360, 768 and 1280 px do not scroll sideways; menu is a drawer on a phone; found and fixed missing main landmarks and h1s, a name mismatch on the upload zone; evidence docs/evidence/browser-checks-2026-12-20.txt)
- [x] 5f axe + keyboard journeys (axe WCAG 2 A/AA in light and dark on every page, no allow-list: found dark-mode contrast failures on every page, fixed in the token generator with a contrast floor; 6 keyboard-only journeys; CI job `browser`)
- [x] 5g visual regression (24 screenshot baselines: 6 screens x light and dark x laptop and phone, made in the Playwright docker image; CI job `visual` runs in the same image; update with `npm run test:browser:update` in e2e)
- [x] 5h performance + Lighthouse gates (Lighthouse mobile, median of 3, 4 public pages, budgets in e2e/lighthouse/budgets.json, step in CI job `browser`; measurement docs/measurements/lighthouse-2026-12-20.json. Found and fixed: landing LCP 3.6 s to 0.96 s (hero faded in from opacity 0), CLS 0.16 to 0 (metric-matched fallback font), render-blocking Google Fonts replaced by self-hosted Inter and CSP tightened, no meta description, no robots.txt, heading order)
- [x] 5i coverage 90/85, MSW, e2e journeys (frontend coverage 93.81 / 87.93 / 91.67 / 94.69 in docs/measurements/frontend-coverage-2026-12-20.json; gate raised to 93 / 87 / 91 / 94; 9 MSW page-level test files; browser journeys spec)
- [x] 5j public pages (invented figures removed: no user, company or speed-up numbers, no "trusted by"; remaining counts come from the page's own lists; example scores labelled sample data; pricing says there is no billing yet and the cancel-anytime answer is gone; tests in honestContent.test.jsx and landmarks.test.jsx)
- [x] 5k FRONTEND.md + ADRs 0030, 0031, 0032 (each names its code, tests and measurement)

## Phase 6-10
- [x] 6 gates: backend coverage unit+integration merged and gated (measured 92.67 / 87.16 / 91.07 / 94.03, CI run 50672068267 green), mutation break 90 (test-enforced), Schemathesis fuzz job (found and fixed a 500 on interview targetRole), frontend property tests (src/shared/lib/properties.test.js)
- [x] 7 operations: alerts, runbooks and SLOs exist (ops/alerts, docs/RUNBOOK.md, docs/SLOS.md); five drills with postmortems in docs/DRILLS.md (game day, backup+restore, JWT rotation, worker kill which found and fixed lost jobs, Mongo step-down); email through Mailpit green in CI
- [x] 8 docs and story: docs index (docs/README.md), link check as a test (backend/test/docsLinks.test.js), readme updated, after.md drafted (re-measured at Phase 10)
- [x] 9 audit prompt written (docs/quality/audit-prompt.md); two independent audit rounds run, each fixed and written up (docs/audit/round-1-fixes.md, docs/audit/round-2-fixes.md), then a closing pass on masking (docs/audit/round-2-fixes.md, closing-pass section)
- [x] 10 final report: docs/quality/after.md (before vs after, each figure with its source, both audit rounds, what is not proven); README, docs/PROGRESS_MASTER.md updated
