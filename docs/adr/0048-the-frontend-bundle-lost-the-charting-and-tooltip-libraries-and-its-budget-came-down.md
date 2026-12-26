# 0048. The frontend bundle lost the charting and tooltip libraries, and its budget came down

Status: Accepted   ·   Date: 2026-12-26

## Context

At 9f345c6 the gzipped JavaScript was 389.95 kB against a budget of 390 kB: the next feature would have failed CI, and the budget had been raised once already. The owner asked for at least 5 kB freed without raising it.

## Where the weight was (gzip, from `node scripts/check-bundle.mjs --print` and the source maps of a build)

| chunk | gzip | what is in it |
|---|---|---|
| entry | 109.7 kB | react-dom, react-router, motion-dom |
| **HiringAnalyticsPage** | **105.3 kB** | **recharts, for two small charts on one page** |
| DashboardLayout | 26.4 kB | Radix menu, tooltip and floating-ui |
| axios | 21.7 kB | axios |
| forms | 18.9 kB | zod and react-hook-form |

## Decision

1. **The two analytics charts (a bar chart of applicants by stage, a line of days to hire by month) are drawn by `shared/components/SimpleChart.jsx`**, plain SVG: scales with its card, four y steps, the value of a point on hover (SVG `<title>`), and a table with the same numbers for a screen reader. No animation. `recharts` and its peer `react-is` are no longer dependencies.
2. **The tooltip** (one use: the search button of the top bar) is 30 lines of React that keep what the tests and ADR 0029 ask for: it shows on hover and on keyboard focus, closes on Escape, is linked with `aria-describedby`, and runs the control's own handlers. `@radix-ui/react-tooltip` is no longer a dependency. This alone freed 2.1 kB.
3. **The budget comes down, as the file says it only does**: total 390 to 290 kB, largest other chunk 112 to 30 kB.

## Result

| | before (the stage B fixes included) | after |
|---|---|---|
| total JavaScript, gzip | 390.2 kB | **284.6 kB** (-105.6 kB) |
| largest chunk other than the entry | 105.3 kB | 24.2 kB |
| entry | 109.7 kB | 109.7 kB (unchanged, 0.3 kB under its budget) |

## Consequences

- The charts look the same at a glance but lose recharts' animation and its tooltip box; the hover value is the browser's title bubble. Two charts did not justify a hundred kilobytes.
- A third kind of chart (a pie, a stacked bar) would be new code in SimpleChart, or a reason to bring a library back for a page that needs it.
- The entry is still within 0.3 kB of its own budget. Nothing here changed it.

## Enforced by

`npm run check:bundle` (CI, "Bundle budget"); frontend `SimpleChart.test.jsx` and `Tooltip.test.jsx`.
