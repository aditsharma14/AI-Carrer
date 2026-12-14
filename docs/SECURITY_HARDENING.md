# Security hardening (R5)

What is enforced, where, and what is not covered. Every row names the test or CI step that fails when it regresses.

| Control | Where | Enforced by |
|---|---|---|
| Security headers on the API (helmet: CSP, HSTS, nosniff, frame, referrer; no `X-Powered-By`) on every response, 404s included | `backend/src/app.js` | `backend/test/securityHardening.test.js` |
| CORS: one configured origin, credentials allowed, never `*`, other origins not echoed, preflight from another origin not granted | `backend/src/app.js` | same |
| Refresh cookie: `httpOnly`, `Secure` in production, `SameSite` from config, path limited to the auth routes | `identity.controller.js` | same (source assertions) |
| Web container headers (nginx) | `frontend/security-headers.conf` | `webHeaders.test.js` and the existing CI curl step |
| JSON body limit 100 kb, answered 413 `PAYLOAD_TOO_LARGE`; malformed JSON answered 400 | `lib/serverLimits.js`, `middleware/error.middleware.js` | `securityHardening.test.js` |
| Slow-client timeouts: headers 30 s, whole request 120 s, keep-alive 65 s (Node defaults: 60 s / 300 s / 5 s) | `lib/serverLimits.js`, `server.js` | `securityHardening.test.js` (a socket that never finishes its headers is closed) |
| Outbound request guard: https only, no credentials in URL, no private/loopback/link-local/metadata addresses, DNS result checked | `lib/ssrfGuard.js` | `test/ssrfGuard.test.js`; the same file fails when a `fetch(` appears in `src/` outside the three reviewed files |
| Lockfile pinning: lockfile present, version >= 2, registry-only URLs, hash on every entry (ratchet below), no `npm install` in images or workflows | `ops/security/check-supply-chain.js` | CI step "Supply-chain check", `test/supplyChain.test.js` |
| SBOM (CycloneDX, production dependencies) for the API and the web app | CI | artifacts `sbom-backend`, `sbom-frontend` |
| Containers run as non-root; the API image runs with a read-only root filesystem, all capabilities dropped and no privilege escalation; `/app` not writable | `.github/workflows/ci.yml` (Docker images job) | the steps "Containers run as a non-root user" and "The API image runs read-only..." |

## Found while doing this

- **Fixed:** an oversized or malformed JSON body was answered `500 Internal server error`; it is now 413 and 400.
- **Not fixed, owner decision:** 125 of 543 entries in `backend/package-lock.json` have neither a `resolved` URL nor an `integrity` hash (the other three lockfiles have none). `npm ci` still installs the locked version, but nothing verifies the bytes. The check holds this at 125 (`ops/security/supply-chain-baseline.json`) and fails if it rises or falls without the baseline being lowered. Regenerating the lockfile fills them in but rewrites a generated file.
- The SSRF guard is not wired to a call site because no route fetches a user-supplied URL today (the allowlist test is what notices the day that changes).

## Not covered

No penetration test, no dependency-confusion check beyond registry-only URLs, no container image vulnerability scan, no WAF. The timeouts were checked on a local socket, not behind a real load balancer.
