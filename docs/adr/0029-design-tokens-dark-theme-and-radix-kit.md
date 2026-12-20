# 0029. The look comes from tokens with a generated dark theme, interactive parts come from Radix, and forms use zod/mini

Status: Accepted   ·   Date: 2026-12-20

## Context

The frontend used Tailwind's stock colors directly in about 600 class names, had no dark mode, and built its own modal and dropdown menus. The hand-written dropdowns had no `aria-expanded`, no arrow keys and no Escape; the modal trapped Tab but did not hide the page behind it from screen readers or lock scrolling. The bundle was near its budget (entry 126.8 kB gzip of 135).

## Decision

1. **Tokens.** `src/shared/styles/tokens.css` holds the font, the two page tones (canvas, surface) and semantic color names (brand, ai, success, warning, danger, info, muted) that point at the Tailwind scales. New code asks for a role, not a shade.
2. **Dark theme by mirroring.** `<html data-theme="dark">` re-points each color scale at its mirror step (50 and 950, 100 and 900, and so on; 500 stays) and `white` at slate-900. `scripts/gen-dark-tokens.mjs` writes `dark.generated.css` from Tailwind's own palette, so every existing class flips without editing a component, and a test fails if the committed file is stale. The choice (light, dark, system) is stored in localStorage and applied before first paint by `public/theme-init.js`, a separate file because the page's CSP allows no inline script. Contrast is checked with axe in a real browser (5f), not assumed.
3. **Radix for what has behaviour.** Dialog (the `Modal`), DropdownMenu (`Menu`, used for the account and organization menus) and Tooltip. Radix is unstyled, accessible and tested for focus handling, ARIA and keyboard use; we style it. This reverses the earlier comment in `Modal.jsx` that a library was over-engineering: the missing behaviours are real accessibility requirements, not exotic ones.
4. **zod/mini.** The form schemas moved from `zod` to `zod/mini`, the same validators built from functions, and `zod` was added to `package.json` (it had been resolved only as a peer of the form resolver). Radix cost more JavaScript than the budget had room for; zod/mini gave back about 25 kB gzip, and `framer-motion` now loads through `LazyMotion` (components import `m as motion`), another 13 kB.
5. **The signed-in shell is its own chunk.** `DashboardLayout` is lazy, so public pages and the login screen do not download the menus and dialog. The entry budget came down from 135 to 110 kB; the other budgets are unchanged.

## Consequences

The first load is smaller than before (entry 105.8 kB against 126.8) even though the app gained a dialog and menu library. Dark mode costs nothing per component, but it is a mirror, not a designed palette: a few surfaces may want a hand-tuned value later. The schemas are written in a less familiar style (`z.string().check(z.minLength(1))`). Radix and its helpers add 39 packages to the lockfile (27 under @radix-ui, 12 helpers such as floating-ui and react-remove-scroll; counted from frontend/package-lock.json) to keep patched (`npm audit` and the supply-chain tests cover them).

## Enforced by

- Commit subject: "frontend: design tokens, generated dark theme, Radix dialog, menu and tooltip, zod/mini"
- Tests: `frontend/src/shared/styles/darkTokens.test.js`, `frontend/src/shared/theme/theme.test.js`, `ThemeToggle.test.jsx`, `themeInit.test.js`, `frontend/src/shared/components/Navbar.test.jsx`, `Modal.test.jsx`, `Tooltip.test.jsx`, `frontend/src/shared/lib/schemas/openapiParity.test.js`
- The bundle budget: `frontend/scripts/check-bundle.mjs` (CI and `npm run verify`)

## Revisit when

axe finds contrast failures in dark mode that a mirror cannot fix, or the bundle budget cannot hold with the next components.
