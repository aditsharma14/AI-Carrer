# Import connectors (R-22)

Library code, not yet wired to a route: `backend/src/modules/connectors/`.

- `csv.js`: RFC 4180 reader (quotes, doubled quotes, embedded commas and newlines, CRLF, BOM); every record keeps its first physical line number; refuses an unterminated quote and files over a row cap.
- `rest.js`: reads a JSON list from an HTTP source through an **injected** transport (production passes the SSRF-guarded client; the file makes no network call itself, which `ssrfGuard.test.js` enforces); follows `next` links within the origin only, caps pages and items, marks 429/5xx as `retryable`.
- `mapping.js`: schema mapping per target field (source column, required, transform trim/lower/int/bool/list/enum, min/max/pattern, default).
- `importer.js`: the pipeline. **Dry run by default** (nothing written); `commit: true` passes each valid record to the caller's `sink` (a repository call carrying the tenant). The report has rows, valid, invalid, duplicates (by a key), committed, missing columns (one message, not one per row), the first 100 errors with line numbers, and up to 20 records it would create.

Tested on synthetic fixtures only (`backend/test/fixtures/connectors/jobs.csv`, fake transports): `backend/test/connectors.test.js`.
Not done: a route or CLI that calls it, candidate imports, retries around the REST source, and per-tenant import limits.
