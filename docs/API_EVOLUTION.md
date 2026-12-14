# API evolution and feature flags (S4)

## Policy for `/api/v1`
- **Within v1 changes are additive only:** new routes, new optional request fields, new response fields. Clients must ignore response fields they do not know. Removing or renaming a route, a field or an error code, tightening validation, or changing a field's type is breaking and needs v2 or the deprecation path below.
- **Every response carries `API-Version: 1`.**
- **Deprecation path:** mark the route with `deprecated({ sunset, successor })` (`middleware/deprecation.middleware.js`): responses get `Deprecation: true`, `Sunset: <HTTP date>` and `Link: <successor>; rel="successor-version"`, and each call increments `api_deprecated_calls_total{route}`. The route is removed only after its sunset date has passed and that counter has been zero for a full release cycle. No route is deprecated today, so no counter data exists.
- **A gate, not just a policy:** `test/apiSurface.test.js` compares the router against `test/fixtures/apiSurface.json` (63 METHOD+path entries). A route that disappears fails the test (breaking); a new route fails it until `node scripts/api-snapshot.js --write` records it and the diff is reviewed. It checks method and path only, **not request or response shapes**; those are covered where contracts exist (`uiApiContract.test.js`, the AI-service contract files).

## Feature flags (`lib/flags.js`, `FEATURE_FLAGS` JSON)
- `enabled: false` is a kill switch (wins over everything); `orgs` is an allowlist; `percent` rolls out by a stable hash of (flag, organization), so an organization never flips back and forth and raising the percentage only adds organizations; anything unset or malformed gives the call site's default, so a typo cannot switch a feature off.
- **Wired to:** `coachSemanticCache` and `coachGrounding` in `coaching.service.js`, both default ON, both tested off (`coachCacheAndStream.test.js`). Flags are read at call time from the environment, so a restart applies a change; there is no admin UI and no per-user targeting.
- **Not covered:** the older `AI_SERVICE_*` strangler flags keep their own mechanism (`config/env.js`); they were not migrated.

## OpenAPI (R-15)
`GET /api/v1/openapi.json` serves an OpenAPI 3.1 document generated from the real route table and each route's Zod validation schema (`backend/src/openapi/`). A committed copy is `docs/openapi.json`; regenerate with `node backend/scripts/openapi.js --write`. `backend/test/openapi.test.js` fails when a route has no one-line summary in `openapi/descriptions.js` (undocumented route), when a summary has no route, when the committed copy drifts, and when a frontend `axiosClient` call matches no documented operation. Not described: response bodies (the code has no response schemas); only the shared error shape and the status classes.
