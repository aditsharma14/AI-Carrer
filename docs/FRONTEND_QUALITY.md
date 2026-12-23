# Frontend quality gates (R-17)

| Gate | Where | What fails it |
|---|---|---|
| Error state on every screen that fetches | `frontend/src/test/screens.test.jsx` (23 screens, a mocked network) | a screen that shows a blank page, an endless skeleton or "nothing here yet" when the request fails (network error and 500 are both tried) |
| No-fetch list is honest | same file | a screen that opens without a request must be named in `NO_MOUNT_FETCH` (6 screens: forms and on-action screens); one that does fetch must not be |
| Accessibility (axe-core, zero serious or critical) | same file, error state of every screen, the three seeker widgets together | any serious/critical axe violation. Colour contrast is checked in a real browser instead (docs/FRONTEND.md, ADR 0030), because jsdom has no layout |
| Offline state | `frontend/src/test/offline.test.jsx` | the banner missing when the browser starts offline or goes offline, or staying after it is back |
| Coverage floors | `frontend/vite.config.js` | statements 93, branches 87, functions 91, lines 94 (measured 93.81 / 87.93 / 91.67 / 94.69 in `docs/measurements/frontend-coverage-2026-12-20.json`; ADR 0032) |
| Bundle budget (gzip) | `frontend/scripts/check-bundle.mjs`, CI step "Bundle budget" | entry over 110 kB, largest other chunk over 112 kB, total JS over 385 kB (measured 109.5 / 105.3 / 380.6 on 2026-12-23 after the product-gap pages; the small pages of each side share one lazy file, `frontend/src/app/pages/`. Before: 106.4 / 105.3 / 393.2, `docs/evidence/round-2-fixes/frontend-final.txt`) |

## Defects the tests found and the fixes
- `usePagination.flattenPages` dropped `isLoading`, `isError` and `refetch`, so every cursor list (jobs, resumes, candidates, mock sessions...) showed "Nothing here yet" while loading and when the request failed. Now returned.
- `OrgSettingsPage` showed a skeleton forever when the request failed; the dashboard widgets, the career roadmap, the analytics page, the mock interview page, and the job selectors on the ranking and screening pages had no error state. Each now shows an `ErrorState` with a retry.
- axe: unnamed `<select>`s (interview type on two pages; `FilterSelect` gained an `ariaLabel` prop), and the resume upload card nested a file input inside `role="button"` and left it unnamed.

## Not covered
Screen-reader output (no screen reader is run), a second browser engine, Lighthouse on signed-in pages. Page-level tests use a fake API, not the real one; the E2E job covers the full-stack journeys. The real-browser, visual and Lighthouse gates are in docs/FRONTEND.md.
