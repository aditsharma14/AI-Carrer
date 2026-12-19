# 0027. No source file over 300 lines in backend/src or ai_service/src, enforced by a test

Status: Accepted   ·   Date: 2026-12-19

## Context

Files over 300 lines had grown in the metrics, masking, AI client, runtime and identity code; reviewers could not hold them in their head and the strict-type and mutation work was harder to scope (the baseline list is `docs/evidence/baseline/`).

## Decision

Files were split at their natural seams (no behaviour change, tests unchanged), and `ops/health/file-size.js` with `backend/test/fileSize.test.js` fails the build when any `.js` file in `backend/src` or `.py` file in `ai_service/src` exceeds 300 lines. The limit is not raised to make a change pass; the file is split instead.

## Consequences

More, smaller files and re-export shims (`metrics.js`, `models.py`) that keep the old import paths working. Generated or data-like Python files are not exempt; a rule that needs an exemption must say why in `docs/CODE_HEALTH.md`.

## Enforced by

- Commit subject: "refactor: ai_service files over 300 lines split"
- Tests: `backend/test/fileSize.test.js`
- Gate: `ops/health/file-size.js`

## Revisit when

a split produces files that are harder to follow than the original (then the seam was wrong, not the limit).
