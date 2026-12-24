# Phase 2: a walk through the real app

Nothing in `backend/` or `frontend/` was changed for this phase. Everything here is evidence.

- **What was run.** The production build of the frontend, served by the API (`SERVE_FRONTEND_FROM_API`), with the BullMQ worker in the same process, against the integration MongoDB (replica set) and Redis from `docker-compose.integration.yml` (database `ai_career_phase2`), and Mailpit for mail. AI provider: the **stub** (canned answers), embeddings: stub. No real model, no network calls, no real data: every name and address is synthetic (`@p2.example.com`).
- **Who drove it.** A real Chromium (Playwright from `e2e/node_modules`), headless, one browser context per person, desktop 1280x800 and 360x740, plus keyboard-only passes. Date 2026-12-24, one Windows 11 machine.
- **Harness.** `harness/*.js` are the scripts (they read `harness/personas.json`, which is not committed: `personas.js` and `seeker.js` create the people). `harness/walk-*.json` are the per-page results of the route walks (heading, console and HTTP errors, unlabeled controls, raw enums, 360 px overflow).
- **Screenshots.** `shots/` holds only the ones a finding cites (the rest of the 240 are not kept).
- Findings and the ranked table: `FINDINGS.md`.
