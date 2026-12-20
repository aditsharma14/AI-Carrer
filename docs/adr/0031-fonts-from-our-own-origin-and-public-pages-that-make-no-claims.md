# 0031. The font is served from our own origin with a metric-matched fallback, and public pages state only what the product does today

Status: Accepted   ·   Date: 2026-12-20

## Context

The first Lighthouse run of the landing page scored performance 81 with a largest paint of 3.6 s and a layout shift of 0.16: the page waited for Google Fonts, then reflowed when Inter replaced the fallback. The Content-Security-Policy had to allow two outside hosts for it. Separately, the landing and About pages carried invented figures and the pricing page promised "cancel anytime" for a product with no billing.

## Decision

1. **Self-host Inter.** `@fontsource-variable/inter` is imported in `src/index.css`; `--font-sans` in `tokens.css` is `'Inter Variable', 'Inter Fallback', …`, where `Inter Fallback` is a local system font adjusted (size-adjust, ascent, descent, line-gap) to Inter's metrics so the swap moves nothing.
2. **Remove the font hosts from the CSP** in `backend/src/lib/frontendFromApi.js`, `frontend/security-headers.conf` and `render.yaml`; `font-src 'self'`.
3. **The hero is visible at first paint** (`initial={false}`), which took the largest paint from 3.6 s to 0.96 s.
4. **Public pages say what is true.** Counts come from the feature lists (`SEEKER_FEATURES.length`), sample data is labelled "Illustration with sample data", no customer or result claims, and the pricing page says there is no billing yet. Every public page has `<main>`, one `<h1>` and headings in order.
5. **Search basics.** A meta description in `index.html` and `public/robots.txt` (allow `/`, disallow `/app/`).

## Consequences

No request leaves the origin for a font, and the CSP is tighter. The font files are part of our build output instead of someone else's server. Changing the copy to add a real customer number now needs a source and a test change, which is the intent.

## Enforced by

- Commit subjects: "frontend: public pages make no customer or result claims and say there is no billing yet (5j) …", "frontend: Lighthouse budgets in CI (5h); self-hosted Inter with a metric-matched fallback, CSP without font hosts …"
- Tests: `backend/test/webHeaders.test.js` (the hosts are absent, `font-src 'self'`), `frontend/src/seo.test.js`, `frontend/src/features/public/honestContent.test.jsx`, `landmarks.test.jsx`
- Measurement: `docs/measurements/lighthouse-2026-12-20.json` (landing performance 98, accessibility 100, best practices 96, SEO 100, LCP 960 ms, CLS 0)

## Revisit when

A real customer, price or result exists to state (add its source), or a second typeface is needed.
