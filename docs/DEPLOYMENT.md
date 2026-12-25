# Deployment guide

How to run AI-Carrer as a **public demo on free resources** (Render + MongoDB Atlas), and what changes for a
real production setup. Everything is prepared in the repository; steps that need **your own accounts, secrets or a
click** are marked **(you)**. No secret is ever committed or sent to anyone but its service: you type each one in
the host's dashboard.

> **This is a demo environment.** Synthetic data only. Uploaded resumes are sent to third-party AI providers
> (Groq, Hugging Face). Do not upload real personal data. Nothing here has been load-tested or measured yet; see
> "What is not proven".

## 1. What gets deployed

```
 browser ──HTTPS──► ai-career-web (Render static site)
                       │  /api/*  proxied (same origin for the browser)   <- UNVERIFIED, see section 5
                       ▼
                  ai-career-api (Render free web service, Docker)
                   ├─ Express API
                   ├─ BullMQ workers + sweeper IN THE SAME PROCESS (RUN_WORKER_IN_API=true)
                   ├──► MongoDB Atlas (free M0)
                   ├──► ai-career-redis (Render free Key Value, private network)
                   └──► Groq / Hugging Face (hosted APIs)
                  ai-career-ai-service (Render free web service, Docker, Python)
                       reached only when an AI_SERVICE_* flag is on (all OFF in the demo)
```

| Part | Render type and plan | Why |
| --- | --- | --- |
| API + worker | web service, **free** | `type: worker` is not free, so the workers run inside the API |
| AI service | web service, **free** | stateless Flask; no flag points at it in the demo |
| Web | static site | free |
| Redis | Key Value, **free** | queues, cache, rate-limit counters |
| MongoDB | Atlas **M0** (outside Render) | free |

No paid resource is used. If a free tier cannot satisfy something below, the answer is to stop and decide, not to
upgrade silently.

## 2. Limits of the free setup (read these before relying on it)

**Render free web services** (from Render's documentation, checked while preparing this file; they change):
spin down after 15 minutes without traffic and take about a minute to wake (the first request after idle is
slow, and a health check may see a timeout); 512 MB RAM and 0.1 CPU; no persistent disk; no fixed outbound IPs;
750 free instance hours per month across free services in the workspace.

**The worker sleeps with the API.** The BullMQ workers run in the API process. While the API is asleep nothing is
processed. A resume uploaded just before the API sleeps is processed when it wakes. If the process restarts, a job
that was running is retried by BullMQ and the **sweeper** (`backend/src/queue/sweeper.js`, every 60 s) re-enqueues
any AI job still `queued` after 5 minutes with no queue entry. That recovery is covered by
`backend/test/integration/sweeper.test.js` and, for the in-API start, by
`backend/test/integration/backgroundWorkers.test.js` (both need Redis and run in CI only).

**Key Value restarts can drop queued jobs.** The free Key Value instance is not persistent (25 MB, 50
connections; it may restart and lose its data). Queued jobs, cached values and rate-limit counters can vanish.
Jobs whose database record is still `queued` are recovered by the sweeper; a job lost between "removed from the
queue" and "database updated" is not. Resumes can be re-uploaded; nothing is only in Redis.

**MongoDB Atlas free (M0)**, from Atlas's own free-cluster page: 0.5 GB storage; 500 connections; **100
operations per second** (excess operations are queued and throttled); 10 GB data in and 10 GB out per rolling 7
days (throttled beyond that); the cluster is paused after 30 days with no connections; one free cluster per
project; no private endpoints or VPC peering. The page does not state whether multi-document transactions work on
M0; the smoke script in Step 2 of the deployment task proves it by registering a user, which uses one. Vector
retrieval is computed in the application (exact cosine, `docs/TECHNICAL_DEBT.md` TD-37), so no Atlas Vector Search
is needed.

**Consequence for measurements:** the 100 ops/s ceiling is shared by everything, so load tests stay at low
concurrency and the results document says so.

## 3. Atlas network exposure (0.0.0.0/0) and how it is reduced

Free Render services have no fixed outbound IPs, and Atlas M0 has no private networking, so the only way for the API
to reach Atlas is to allow `0.0.0.0/0` in Atlas "Network Access". That makes the database port reachable from the
whole internet; only credentials and TLS stand in the way. Mitigations (all **(you)**, in Atlas):

1. A **dedicated database user** for this app with the `readWrite` role on this one database only, never an Atlas
   admin or `atlasAdmin` user.
2. A **long random password you generate and type yourself** in Atlas, then paste into `MONGODB_URI` in the Render
   dashboard. Use 32+ random characters; URL-encode special characters in the URI.
3. **TLS only**: use the `mongodb+srv://` string (TLS is on by default on Atlas).
4. **A cluster with nothing else in it**: no other databases, no real data. If it is ever exposed, the loss is
   synthetic data.
5. Remove `0.0.0.0/0` and tighten to real IPs the moment the app moves to a host with a fixed egress IP.

## 4. Deploy, step by step

1. **(you)** Create accounts: Render, MongoDB Atlas (free M0 cluster, project dedicated to this app), Groq key
   (console.groq.com/keys), Hugging Face token (permission "Make calls to Inference Providers").
2. **(you)** Atlas: create the database user and Network Access entry described in section 3. Copy the connection
   string.
3. **(you)** Render: **New > Blueprint**, pick this repository. Render reads [`render.yaml`](../render.yaml) and
   shows what it will create: four free resources (Key Value, API, AI service, static site). The Blueprint was
   written without Render's validator; if the dashboard names a schema error, fix that line and continue.
4. **(you)** When asked for secrets (`sync: false`), fill in the checklist in section 6. For values that depend on
   URLs Render assigns (`CLIENT_ORIGIN`, `AI_SERVICE_URL`, `AI_NODE_CALLBACK_URL`), enter a placeholder, then
   correct them after the first deploy.
5. After the first deploy, note each service's real `https://...onrender.com` URL. **The URLs may carry a suffix**
   (for example `ai-career-api-x1y2.onrender.com`) if the name was taken. Then:
   - edit the `/api/*` rewrite `destination` in `render.yaml` (and push) if the API's host differs from
     `ai-career-api.onrender.com`;
   - set `CLIENT_ORIGIN` on the API to the static site's URL (exact, `https://`, no trailing slash);
   - set `AI_SERVICE_URL` (API) and `AI_NODE_CALLBACK_URL` (AI service).
   - Press **Manual Deploy** on the changed services. Auto-deploy is off on all of them, deliberately.
6. Run the first-deploy check ([`FIRST_DEPLOY_CHECK.md`](FIRST_DEPLOY_CHECK.md), section 5), then the verification script (section 8).

## 5. The same-origin `/api/*` proxy: UNVERIFIED, with a stop rule

The refresh-token cookie is `httpOnly` and is sent only when the request is same-site with the page. `*.onrender.com`
sites count as different sites from each other, so a static site on one subdomain and an API on another would need
`COOKIE_SAMESITE=none`, which some browsers block as a third-party cookie. The Blueprint therefore routes
`/api/*` through the static site (`VITE_API_URL=/api/v1`, `COOKIE_SAMESITE=lax`), so the browser only talks to one
origin.

Render's documentation says a rewrite destination can be a full public URL. It does **not** say whether HTTP
methods other than GET, request bodies, cookies (`Set-Cookie` on the way back), `Authorization` headers, the
client IP or long responses survive. That can only be established by deploying. **First-deploy check**, in the
browser at the static site's URL, with the network tab open:

1. `POST /api/v1/auth/signup` returns JSON from the API (not the SPA's HTML), status 201.
2. The response has `Set-Cookie` for the refresh token, and a following `POST /api/v1/auth/refresh` succeeds
   without logging in again.
3. A resume upload (multipart POST) reaches the API.

The exact browser steps (including how to see what the rate limiter keys on) are in
[`FIRST_DEPLOY_CHECK.md`](FIRST_DEPLOY_CHECK.md).

**If any of them fails: STOP.** Do not switch to `COOKIE_SAMESITE=none` and do not buy a domain. Use the
single-service variant (section 5a), which needs neither.

### 5a. Single-service variant (`SERVE_FRONTEND_FROM_API`)

With `SERVE_FRONTEND_FROM_API=true` the API serves the built React app itself and falls back to `index.html` for non-API
GET routes: one origin, no proxy, `COOKIE_SAMESITE=lax`. **Off by default**; nothing changes unless you set it.
Implementation: [`backend/src/lib/frontendFromApi.js`](../backend/src/lib/frontendFromApi.js), wired in `app.js` at two points:
existing files before body parsing and the rate limit (page loads do not spend the API's budget), the `index.html` fallback after
every API route. `/api/*`, `/internal/*` and the probes are never answered with HTML (an unknown `/api/...` is the normal JSON 404), a
missing file with an extension is a 404, and only GET/HEAD get the fallback. Tests: `backend/test/frontendFromApi.test.js` (against
the real app). To use it, deploy [`render.single.yaml`](../render.single.yaml) (one API service built from
[`Dockerfile.single`](../Dockerfile.single), no static site, no rewrite; same free plans, same variables, `CLIENT_ORIGIN` = the API's own URL).
Build the image locally with `docker build -f Dockerfile.single -t single .` (CI builds it on every push).

**Client IP behind the proxy.** `TRUST_PROXY=1` trusts one hop. Behind Render's load balancer that is the client.
Behind a static-site proxy in front of it, the API may see the proxy's address for everyone, so the per-IP rate
limit would count all users together. Check it once (section 8 prints rate-limit headers; a second browser on
another network must not share the first one's remaining count). If they are shared, the rate limit protects the
demo as one bucket, which is acceptable for a demo but must be written down in the results.

## 6. Variable checklist (which variable goes in which service)

Set in the Render dashboard. **S** = secret you type; **auto** = set by the Blueprint (shown for completeness).

**Account mail (2026-12-06):** password-reset and verification links need a real mail transport. `EMAIL_PROVIDER=log` (the default) sends nothing, so forgot-password will silently not deliver; `smtp` needs the SMTP variables and `CLIENT_ORIGIN` set to the site URL, because links are built from it. `EMAIL_PROVIDER=dev` is refused in production by design. Optional: `ACCOUNT_TOKEN_MAX_PER_HOUR` (3), `AUTH_TOKEN_RESPONSE_FLOOR_MS` (250). No hosting file was changed.

**ai-career-api**

| Variable | How | Value |
| --- | --- | --- |
| `MONGODB_URI` | S | Atlas string for the dedicated user (section 3) |
| `JWT_ACCESS_SECRET` | S | random 48+ chars (`openssl rand -base64 48`), different from the next |
| `JWT_REFRESH_SECRET` | S | random 48+ chars |
| `METRICS_TOKEN` | S | random; `/metrics` answers 404 in production without it |
| `CLIENT_ORIGIN` | S | static site URL, exact |
| `GROQ_API_KEY` | S | Groq key |
| `HF_TOKEN` | S | Hugging Face token |
| `AI_SERVICE_URL` | S | AI service URL (used only when a flag is on) |
| `AI_SERVICE_SECRET` | S | random; **identical** on the AI service |
| `NODE_ENV=production`, `TRUST_PROXY=1`, `RUN_WORKER_IN_API=true`, `AI_QUEUE_CONCURRENCY=2`, `RATE_LIMIT_STORE=redis`, `COOKIE_SAMESITE=lax`, `AI_PROVIDER=groq`, `EMBEDDING_PROVIDER=huggingface`, `AI_FALLBACK_PROVIDERS=huggingface`, `AI_SERVICE_TIMEOUT_MS=5000` | auto | |
| `REDIS_HOST`, `REDIS_PORT` | auto | from the Key Value service |
| `AI_SERVICE_MATCH`, `_RETRIEVAL`, `_LLM`, `_PARSE`, `_COACH`, `_AGENT` | auto | all `false` |

**ai-career-ai-service**

| Variable | How | Value |
| --- | --- | --- |
| `AI_SERVICE_SECRET` | S | same as the API |
| `AI_NODE_CALLBACK_URL` | S | the API's public URL, no trailing slash |
| `GROQ_API_KEY`, `HF_TOKEN` | S | the provider keys live on this service too (it calls the providers) |
| `WEB_CONCURRENCY=1`, `AI_PROVIDER=groq` | auto | |

**ai-career-web** (build-time): `VITE_API_URL=/api/v1` (auto). Nothing secret.

The startup log of the API prints one `features enabled` line (names only, never values) and a
`production config notice` for risky settings (proxy trust off, in-memory rate limit, stub provider, log-only
email). Read it after every deploy.

## 7. The AI service is OFF in the demo

All `AI_SERVICE_*` flags are `false`: every capability runs its JavaScript path. They are enabled only for a
measurement run:

1. **Warm up**: the free AI service sleeps. Call `GET <ai-service>/ready` and one capability call first, and record
   the warm-up in the results.
2. Set one flag (for example `AI_SERVICE_MATCH=true`) on the API and redeploy; run the measurement.
3. **To turn the AI service off again**: set every `AI_SERVICE_*` flag back to `false` (or just clear
   `AI_SERVICE_URL`) and redeploy the API. Capabilities fall back to JavaScript on their own if the service is slow
   or down, so a stopped AI service never breaks the product.

## 8. Verify the deployment

**Before any tester signs up, run the embedding refresh once.** After the first deploy, with the database reachable and
the embedding provider configured, run `cd backend && node scripts/backfill-embeddings.js --refresh` one time (add
`--inline` only if the queue is not running; see the header of that script). It re-embeds every resume that already has
vectors so that none is left over from before masking existed ([ADR 0014](adr/0014-mask-protected-attributes-before-scoring.md),
R-37). On an empty database it does nothing, which is the expected case on a first deploy, so run it anyway and keep
its printed summary. **Date run on the production database: NOT YET RUN** (fill in the date and the summary line here when it is done;
it has not been run against any database as of 2026-12-06).

```bash
cd backend
npm run check:deployment -- https://<api-host> https://<web-host>
```

It checks liveness and readiness, HTTPS, security headers, clean JSON 404s, that protected routes refuse anonymous
requests, that `/metrics` is not public, that CORS rejects other origins, and that the web app and its deep links
load. Then, by hand: sign up, upload a synthetic resume, confirm it parses (this exercises the queue, the worker,
the AI provider and the database). The first request after idle takes about a minute; that is the free plan, not a
failure.

Then the one check that writes: `node scripts/smoke-deployment.js https://<api-host>/api/v1 --yes` signs up a throwaway account, signs in,
refreshes, deletes the account and confirms it can no longer sign in (`backend/test/integration/smokeDeployment.test.js` runs it against the real app).

## 9. Rolling back

- **Code:** in Render, open the service > **Events** and redeploy the previous successful deploy; or `git revert`
  the commit and press Manual Deploy. Auto-deploy is off, so a bad push does nothing until you deploy.
- **Config:** each environment variable change is its own deploy; set the old value back.
- **Database:** schema changes are not migrated automatically, so keep them backward compatible (add fields with
  defaults; never repurpose or drop them in the same release).

## 10. Rotating secrets (all **(you)**, in the dashboards)

| Secret | How to rotate | Effect |
| --- | --- | --- |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | set new random values on the API, deploy | everyone is signed out |
| `AI_SERVICE_SECRET` | set the **same** new value on the API and the AI service, deploy both | calls fail (and fall back to JavaScript) between the two deploys |
| `METRICS_TOKEN` | set a new value, deploy | old bearer token stops working |
| Atlas password | change it in Atlas, update `MONGODB_URI`, deploy the API | brief outage; the API reconnects |
| `GROQ_API_KEY`, `HF_TOKEN` | create a new key at the provider, set it on the API **and** the AI service, deploy, then revoke the old key | none if done in that order |

Never paste a secret into an issue, a chat or the repository. If one leaks, rotate it first.

## 11. What is not proven

- The Blueprint has not been validated by Render and has never been deployed. `render.single.yaml` and `Dockerfile.single`
  are the same: CI builds the image and checks it contains the frontend and the API, but nothing has run it on Render.
- The `/api/*` proxy (section 5) and the client-IP behaviour behind it are unverified.
- Atlas M0 transaction support is not stated by Atlas's page; it is proven (or not) by the first signup.
- No latency, throughput or capacity number exists for the deployed system. None may be quoted until the
  measurement step produces `docs/DEPLOYED_RESULTS.md` from raw JSON in `docs/measurements/`.

## 12. Beyond the demo (a real production)

- **Several API instances:** rate limits already live in Redis (`RATE_LIMIT_STORE=redis`), so they are shared.
  Refresh tokens remain one session per user (a second device signs the first out).
- **A separate worker:** the same image runs `node src/worker.js` (no HTTP port), with `RUN_WORKER_IN_API=false` on the
  API. Needs a paid worker service or any container host.
- **Persistent Redis and a fixed-IP host** remove the Key Value data-loss limit and the `0.0.0.0/0` Atlas rule.
- **Backups:** enable Atlas backups and restore one into a scratch cluster before relying on it (M0 has none).
- **Other hosts:** release images are built by [`release.yml`](../.github/workflows/release.yml)
  (`git tag v0.1.0 && git push origin v0.1.0`) and published to `ghcr.io/<owner>/ai-career-api` and
  `ghcr.io/<owner>/ai-career-web`. The API listens on `PORT` (default 4000) with `/health` and `/ready`. Or run
  everything locally with `docker compose up --build`.
