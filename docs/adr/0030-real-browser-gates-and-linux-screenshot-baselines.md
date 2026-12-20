# 0030. The layout, accessibility, keyboard and look of the app are checked in a real browser, and the screenshot baselines are made in the same Linux image CI uses

Status: Accepted   ·   Date: 2026-12-20

## Context

jsdom has no layout, so it cannot see sideways scroll, colour contrast, focus order in a real page, or a changed pixel. The unit-level axe test said so itself (docs/FRONTEND_QUALITY.md: "Colour contrast is not checked"). Screenshots made on Windows differ from screenshots made on Linux (fonts, anti-aliasing), so baselines made on the developer machine would fail in CI on the first run.

## Decision

1. **A second Playwright config for the browser, against the built app.** `e2e/playwright.browser.config.js` runs `e2e/browser/*.spec.js` against `vite preview` (or any address in `BROWSER_BASE_URL`). The API is faked in the browser (`e2e/browser/support.js`), so these checks need no database. The existing full-stack config is unchanged.
2. **What is checked.** Layout at 360, 768 and 1280 px on 19 pages (no sideways scroll; menu drawer on a phone, fixed column otherwise); axe WCAG 2 A and AA in light and dark with no allow-list; keyboard journeys (skip link, Ctrl+K palette, `g` shortcuts, `?`, menu focus return, theme toggle, drawer focus trap and return); sign-in journeys.
3. **The axe check waits for fade-ins to finish.** Text caught at 40% opacity failed contrast only on the slower CI runner; the helper waits until on-screen animated text is at opacity 1.
4. **Visual regression with baselines from the CI image.** `e2e/browser/visual.spec.js` takes 6 screens × light/dark × phone/laptop (24 PNGs in `e2e/browser/__screenshots__/`) with reduced motion and with the web-font requests blocked. The baselines are made inside `mcr.microsoft.com/playwright:v1.65.2-noble`, and the CI `visual` job runs in the same image (`container:`). The image tag must equal the `@playwright/test` version in `e2e/package-lock.json`. Allowed difference: 0.2% of pixels.
5. **Lighthouse budgets.** `e2e/lighthouse/run.mjs` (mobile preset, median of 3, four public pages) fails the CI browser job under the floors in `e2e/lighthouse/budgets.json`: performance 85, accessibility 100, best practices 90, SEO 100; LCP 2500 ms, CLS 0.1, TBT 400 ms, FCP 1800 ms.
6. **Browser jobs have a timeout** (15 minutes), see `backend/test/workflowTimeouts.test.js`.

## Consequences

The checks found real defects the unit tests could not: public pages without `<main>` or an `<h1>`, dark-mode text below 4.5:1, an upload zone whose accessible name did not match its label, and focus that did not return after the mobile drawer closed. Updating a baseline needs Docker (see docs/FRONTEND.md); the Windows screenshots would not match. The browser job costs about 3 minutes of CI, the visual job about 1.

## Enforced by

- Commit subjects: "frontend: browser checks (layout at 3 widths, axe in light and dark, keyboard journeys) against vite preview, CI job; fixes they found …", "frontend: visual regression, 24 screenshot baselines made in the Playwright docker image, CI job in the same image (5g)", "frontend: Lighthouse budgets in CI (5h) …"
- Tests: `e2e/browser/responsive.spec.js`, `a11y.spec.js`, `keyboard.spec.js`, `journeys.spec.js`, `visual.spec.js`; `e2e/lighthouse/run.mjs` with `budgets.json`
- Evidence: `docs/evidence/browser-checks-2026-12-20.txt` (104 passed), `docs/measurements/lighthouse-2026-12-20.json`
- CI jobs "Browser checks (layout, axe, keyboard)" and "Visual regression (screenshots)" in `.github/workflows/ci.yml`

## Revisit when

Baseline updates become frequent enough that reviewing 24 images is a burden (move to a hosted comparison tool), or a second browser engine needs to be covered.
