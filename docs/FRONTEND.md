# The frontend

React 19 + Vite 8 + Tailwind 4, plain JS/JSX (no `.ts` files; types come from `checkJs` and JSDoc, ADR 0029 and docs/TYPECHECK.md). Data comes from TanStack Query over an axios client; forms are React Hook Form with `zod/mini`; motion is framer-motion through `LazyMotion`.

## Map

| Where | What |
|---|---|
| `frontend/src/app/` | providers, router (lazy routes), `DashboardLayout` (the signed-in shell, its own chunk), guards |
| `frontend/src/features/<area>/` | one folder per area: auth, dashboard, resumes, jobs, candidate-ranking, coaching, interview, learning, roadmap, organizations, analytics, account, palette, public |
| `frontend/src/shared/components/` | the kit (Button, Input, Card, Badge, DataTable, Modal, Menu, Tooltip, ErrorState, EmptyState, Skeleton, ...) |
| `frontend/src/shared/styles/` | `tokens.css` and the generated `dark.generated.css` |
| `frontend/src/shared/theme/` | the light / dark / system preference (stored under the `theme` key) |
| `frontend/src/test/` | shared test setup, the fake API (`msw.js`), the render harness, page-level tests |
| `e2e/` | Playwright: full-stack journeys (`tests/`), real-browser checks (`browser/`), Lighthouse (`lighthouse/`) |

## Design system

- **Tokens, not shades.** Colour roles (brand, ai, success, warning, danger, info, muted, canvas, surface) are in `tokens.css`. New code asks for a role.
- **Dark mode is generated.** `frontend/scripts/gen-dark-tokens.mjs` (`node scripts/gen-dark-tokens.mjs`) mirrors each Tailwind scale and then lifts every text step (400, 500, 600) to the first step that reaches 4.5:1 against the lightest dark surface. `src/shared/styles/darkTokens.test.js` fails if the committed file is stale or a text step is under 4.5:1. The choice is applied before first paint by `public/theme-init.js` (the CSP allows no inline script). ADR 0029.
- **Radix** for Dialog (`Modal`, also the mobile menu drawer in `Sidebar`), DropdownMenu (`Menu`) and Tooltip. Focus is returned to the opener when a drawer closes (`Sidebar.test.jsx`, `e2e/browser/keyboard.spec.js`).
- **Workshop.** `npm run workshop` serves every kit component in every state, light and dark, with an axe panel (Ladle, `frontend/.ladle/config.mjs`). `npm run workshop:build` runs in CI so a broken story fails the PR.
- **Every screen that fetches has a loading, an empty and an error state with a retry** (`src/test/screens.test.jsx`, and the page-level tests).
- **Keyboard.** Ctrl/Cmd+K opens the command palette, `?` lists shortcuts, `g` then 1 to 9 jumps to that sidebar item, the first Tab stop is a skip link. Reduced-motion preference turns animation off (`src/app/reducedMotion.test.jsx`).

## Fonts and public pages (ADR 0031)

Inter is served from our own origin; the CSP has no font hosts. Public pages state only what the product does today (no customer numbers, no billing). Edit copy in `src/features/public/`; `honestContent.test.jsx` and `landmarks.test.jsx` will tell you if a claim, a landmark or a heading level breaks.

## How the frontend is checked

| Gate | Command | Where it runs | Detail |
|---|---|---|---|
| Lint, format, strict types | `npm run lint`, `npm run format:check`, `npm run typecheck` | CI "Frontend lint, test and build" | strict `checkJs` over all of `src`, 0 errors |
| Unit and page-level tests | `npm test` | same | ADR 0032; MSW fake API in `src/test/msw.js` |
| Coverage gate | `npm run test:coverage` | same | thresholds in `vite.config.js` (93 / 87 / 91 / 94), measured in `docs/measurements/frontend-coverage-2026-12-20.json` |
| Bundle budget (gzip) | `npm run check:bundle` | same | entry 110, largest other chunk 112, total JS 400 kB |
| Layout, axe, keyboard, journeys in a browser | `cd e2e && npm run test:browser` | CI "Browser checks" | ADR 0030 |
| Lighthouse | `node lighthouse/run.mjs` (needs `vite preview` running) | same job | budgets in `e2e/lighthouse/budgets.json` |
| Visual regression | `npm run test:browser -- visual` | CI "Visual regression" (Playwright Linux image) | 24 baselines |

### Updating the screenshot baselines

Only when the look changed on purpose, and only in the CI image (Windows screenshots will not match):

1. `cd frontend && npm run build`, then start the preview so the container can reach it: `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=host.docker.internal npm run preview -- --port 4173 --strictPort --host 0.0.0.0`
2. In another shell: `docker run --rm --add-host=host.docker.internal:host-gateway -v "<repo>/e2e:/work" -w /work -e BROWSER_BASE_URL=http://host.docker.internal:4173 -e CI=true mcr.microsoft.com/playwright:v1.65.2-noble node node_modules/@playwright/test/cli.js test -c playwright.browser.config.js visual --update-snapshots` (on Git Bash set `MSYS_NO_PATHCONV=1`).
3. Run it again without `--update-snapshots` to see it is stable, look at the changed PNGs, commit them with the change that caused them. The image tag must equal the `@playwright/test` version in `e2e/package-lock.json`.

## Known limits

- Dark mode is a mirror with a contrast floor, not a hand-designed palette.
- The fake API in tests can drift from the real one; the OpenAPI parity test (`src/shared/lib/schemas/openapiParity.test.js`) and the full-stack Playwright job cover the shapes that matter most.
- Lighthouse runs on four public pages, not the signed-in app (it needs a session).
- jsdom runs have a local flake (docs/TECHNICAL_DEBT.md, FLAKE-2) that CI has never shown.
