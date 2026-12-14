# Frontend quality gates (R-17)

| Gate | Where | What fails it |
|---|---|---|
| Error state on every screen that fetches | `frontend/src/test/screens.test.jsx` (23 screens, a mocked network) | a screen that shows a blank page, an endless skeleton or "nothing here yet" when the request fails (network error and 500 are both tried) |
| No-fetch list is honest | same file | a screen that opens without a request must be named in `NO_MOUNT_FETCH` (6 screens: forms and on-action screens); one that does fetch must not be |
| Accessibility (axe-core, zero serious or critical) | same file, error state of every screen, the three seeker widgets together | any serious/critical axe violation. Colour contrast is not checked: jsdom has no layout, so that rule cannot run |
| Offline state | `frontend/src/test/offline.test.jsx` | the banner missing when the browser starts offline or goes offline, or staying after it is back |
| Coverage floors | `frontend/vite.config.js` | statements 55, branches 52, functions 40, lines 58 (measured 57.5 / 54.3 / 42.4 / 61.3; they were 33.0 / 30.9 / 23.9 / 34.9) |
| Bundle budget (gzip) | `frontend/scripts/check-bundle.mjs`, CI step "Bundle budget" | entry over 135 kB (measured 125.2), largest other chunk over 112 kB (105.2, the analytics page with its chart library), total JS over 400 kB (373.3) |

## Defects the tests found and the fixes
- `usePagination.flattenPages` dropped `isLoading`, `isError` and `refetch`, so every cursor list (jobs, resumes, candidates, mock sessions...) showed "Nothing here yet" while loading and when the request failed. Now returned.
- `OrgSettingsPage` showed a skeleton forever when the request failed; the dashboard widgets, the career roadmap, the analytics page, the mock interview page, and the job selectors on the ranking and screening pages had no error state. Each now shows an `ErrorState` with a retry.
- axe: unnamed `<select>`s (interview type on two pages; `FilterSelect` gained an `ariaLabel` prop), and the resume upload card nested a file input inside `role="button"` and left it unnamed.

## Not covered
Real-browser accessibility (focus order, contrast, screen reader output), visual regressions, performance in a browser (the bundle budget is bytes, not time), and the `Navbar`, `TypewriterText` and hook files that still have no test. Error states are tested with a mocked network, not the real API; the E2E job covers the two happy journeys.
