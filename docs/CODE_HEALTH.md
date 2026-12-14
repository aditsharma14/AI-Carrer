# Code health ratchets (R-20)

`node ops/health/code-health.js` (CI, backend job) measures four things over `backend/src` and fails if any number moves from `ops/health/baseline.json`
(up = regression; down = lower the baseline with `--write`).

| Measure | Baseline (2026-12-14, local) | What it is |
|---|---|---|
| circular | 1 | one 5-file require cycle: `ai/client/aiClient.js`, `ai/client/providers/aiServiceEmbeddings.js`, `ai/client/providers/index.js`, `ai/serviceClient.js`, `lib/metrics.js` |
| unusedFiles | 0 | files nothing requires, excluding entry points and files referenced by name in scripts, tests or eval (lenient) |
| complexFunctions | 13 | functions over cyclomatic complexity 20 (ESLint `complexity`), per file in the baseline detail |
| duplicateBlocks | 0 | identical 12-line normalised blocks in different files (aligned windows only, so it undercounts) |

**Not the named tools.** madge, knip and jscpd could not be installed beside TypeScript 7 (madge peer-requires TypeScript 5), so these are small in-repo
equivalents. Their numbers are not comparable with the real tools; swap them in when the peer conflict is gone.

The error taxonomy part of R-20 is `backend/src/lib/errorCodes.json` with `backend/test/errorTaxonomy.test.js` and `frontend/src/shared/api/errorMessages.test.js`.
