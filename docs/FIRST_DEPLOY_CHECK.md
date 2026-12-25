# First deploy and the `/api/*` proxy check

You do every click and every secret. Nothing here asks you to paste a secret anywhere but the dashboard fields named.
Button labels in Render and Atlas change from time to time; if one differs, use the nearest match. Reference:
[`DEPLOYMENT.md`](DEPLOYMENT.md) (limits, secrets, rollback), [`render.yaml`](../render.yaml) (two services plus a static site),
[`render.single.yaml`](../render.single.yaml) (one service, the fallback).

## A. Atlas (once)

1. cloud.mongodb.com > create a **Project** just for this app > **Create a cluster** > choose **M0 Free**, any region near Render's
   Oregon (for example AWS us-west-2).
2. **Database Access > Add New Database User**: authentication **Password**, username `ai_career_app`, click **Autogenerate Secure
   Password** (or type 32+ random characters). Copy it somewhere only you see. **Built-in Role: Only read and write to a specific
   database** > `readWrite` on database `ai_career_demo`. Never `atlasAdmin`.
3. **Network Access > Add IP Address > Allow Access From Anywhere** (`0.0.0.0/0`). This is the exposure explained in
   DEPLOYMENT.md section 3; the dedicated user and the empty cluster are what limit it.
4. **Database > Connect > Drivers**: copy the `mongodb+srv://...` string. Put your password in it (URL-encode `@ : / ? # %`) and add the
   database name before the `?`: `...mongodb.net/ai_career_demo?retryWrites=true&w=majority`. This is the value of `MONGODB_URI`.

## B. Render

1. render.com > **New > Blueprint** > connect GitHub > repo `aditsharma14/AI-Carrer`, branch `main`, Blueprint file `render.yaml`.
   Render lists four free resources (Key Value, API, AI service, static site). If it names a schema error, tell me the exact text.
   If it asks for a payment method or shows a paid plan, **stop**.
2. Fill the prompted secrets exactly as in DEPLOYMENT.md section 6. Generate random values locally, for example
   `openssl rand -base64 48` (or any password manager), one per secret:

   | Service | Variable | Value |
   | --- | --- | --- |
   | ai-career-api | `MONGODB_URI` | from A.4 |
   | ai-career-api | `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `METRICS_TOKEN` | three different random values |
   | ai-career-api | `GROQ_API_KEY`, `HF_TOKEN` | your provider keys |
   | ai-career-api | `AI_SERVICE_SECRET` | random; the **same** value on the AI service |
   | ai-career-api | `CLIENT_ORIGIN` | placeholder `https://placeholder.invalid` for now |
   | ai-career-api | `AI_SERVICE_URL` | placeholder for now |
   | ai-career-ai-service | `AI_SERVICE_SECRET` | same as the API |
   | ai-career-ai-service | `AI_NODE_CALLBACK_URL` | placeholder for now |
   | ai-career-ai-service | `GROQ_API_KEY`, `HF_TOKEN` | same provider keys |

3. Create it. Wait for the builds (the first one is slow). On each service's page, copy its URL from the top (`https://....onrender.com`).
4. **If the API's host is not exactly `ai-career-api.onrender.com`** (a suffix was added): the `/api/*` rewrite in `render.yaml` points at the
   wrong host. Tell me the real host; I will change that one line and you push/redeploy the static site. Do not edit secrets for this.
5. API service > **Environment**: set `CLIENT_ORIGIN` to the static site's URL (`https://<web>.onrender.com`, no trailing slash) and
   `AI_SERVICE_URL` to the AI service URL. AI service > Environment: `AI_NODE_CALLBACK_URL` = the API's URL. **Save** and
   press **Manual Deploy > Deploy latest commit** on the API and the AI service (auto-deploy is off).
6. Open `https://<api>/health`: expect `{"status":"ok"}` (the first request after idle takes about a minute).
   Open `https://<api>/ready`: expect `status: ready` with mongodb and redis both ok. Not ready means a wrong `MONGODB_URI` or Atlas
   network rule; the JSON names the dependency. API service > **Logs**: find the line `features enabled` and confirm
   `workerInApi: true`, `rateLimitStore: "redis"`, `cookieSameSite: "lax"`, `aiService.enabledCapabilities: []`.

## C. The proxy check (does the static site's `/api/*` rewrite work?)

Open the static site URL in a **private window** (so no old cookies), then DevTools (F12) > **Network** tab, tick **Preserve log**.

**C1. Methods and bodies.** Console tab, paste (it uses a throwaway account with generated values; nothing secret):

```js
const rid = crypto.randomUUID().slice(0, 8);
window.pw = crypto.randomUUID() + 'Aa1!';
window.email = `probe-${rid}@example.invalid`;
const r = await fetch('/api/v1/auth/signup', { method: 'POST', credentials: 'include',
  headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
  body: JSON.stringify({ name: 'Probe', email: window.email, password: window.pw, organizationName: 'Probe Org ' + rid, role: 'seeker' }) });
console.log(r.status, r.headers.get('content-type'), Object.keys(await r.clone().json()));
window.token = (await r.json()).accessToken;
```

Pass: `201 application/json [...'accessToken'...]`. The JSON body arrived and the POST method was kept. Fail signs: `404`, `405`,
`text/html` (the rewrite returned the site's `index.html`), a redirect, or a `400` saying the body is missing/invalid (the proxy
dropped it). Atlas M0 transactions are also exercised here: a `500` that mentions transactions means M0 refused them; tell me.

**C2. Set-Cookie comes back and is sent again.** Network tab > click the `signup` request > **Headers > Response Headers**: there
must be `set-cookie: refreshToken=...; Path=/api/v1/auth; HttpOnly; Secure; SameSite=Lax`. Then **Application > Cookies > the site's
URL**: a `refreshToken` cookie exists. Then run:

```js
const r2 = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
console.log(r2.status);
```

Pass: `200`. Fail signs: no `set-cookie` in the response (the proxy stripped it), cookie present but `401`/`403` on refresh (cookie not forwarded
to the API, or `X-Requested-With` dropped).

**C3. Authorization and custom headers.**

```js
const me = await fetch('/api/v1/auth/me', { headers: { Authorization: 'Bearer ' + window.token } });
console.log(me.status, await me.json());
const noauth = await fetch('/api/v1/auth/me');
console.log(noauth.status);
```

Pass: `200` with your probe user, and `401` without the header. A `401` on the first means `Authorization` was dropped.

**C4. A multipart upload reaches the API.** Sign in through the UI as that probe user (email printed by `window.email`; the password is
`window.pw`; copy them from the console before closing), upload a **synthetic** resume from `backend/eval/data` and watch the parse
finish. Network tab: the upload request is `POST /api/v1/...` with status `2xx`, not `413` or `502`. A proxy size limit shows as
`413`/`502` here and nowhere else. Report the status and the file size.

**C5. What the API sees as the client IP (the rate limiter's key).** The limiter keys anonymous and first-pass requests on `req.ip`
(`TRUST_PROXY=1`). The API logs every request in Apache "combined" format whose first field is exactly `req.ip`.
1. Find your real public IP: search "what is my ip" in a browser tab (this is your own address, it stays on your screen).
2. Do any request through the site (for example reload it so `/api/v1/auth/me` is called, or rerun C3).
3. API service > **Logs**: find the line for `GET /api/v1/auth/me`. The first field is the IP the API used.
   - It equals your public IP: the proxy forwards the real client address. The limiter is per-user.
   - It is a Render/Cloudflare-looking address, identical for every request: all users share one bucket (`auth` tier: 20 signups/logins
     per 15 minutes in total; `ip` tier: 3000 requests per minute in total). Tell me which address; do not change `TRUST_PROXY` yourself.
4. Second confirmation: repeat step 2 from a different network (phone on mobile data, no Wi-Fi). Different first fields in the log = keyed
   per client. The same first field for both = shared.
5. To see the counters themselves, request a path that only the first-pass (IP) limiter touches: in the Console run
   `(await fetch('/api/v1/nope')).headers.get('ratelimit-remaining')` (a 404 that still carries the `ip` tier's `RateLimit-*` headers, limit 600 per minute; on
   authenticated routes the later per-user limiter overwrites it, so do not read it there). Note the number. Make 5 such requests from the
   phone, then read it again on the laptop: a drop of about 5 more than your own requests explain confirms a shared bucket.

## D. Report back

Send me, per check: C1 status and content-type; C2 `set-cookie` present yes/no and refresh status; C3 two statuses; C4 status and size;
C5 whether the log IP equals your public IP (yes/no, no need to paste the IP). Also the exact API URL host. **Do not paste any secret,
token, cookie value or password.**

- **All pass:** I proceed to Step 2 with the two-service layout.
- **Any fail:** I do **not** change cookies to `SameSite=None` and you do **not** buy a domain. Switch to the single-service variant
  (section E), which removes the proxy.

## E. Fallback: one service (`SERVE_FRONTEND_FROM_API`)

1. Render dashboard: delete the static site `ai-career-web` and the API from the first Blueprint (or all of its resources: the Key
   Value instance is cheap to recreate), then **New > Blueprint** with Blueprint file `render.single.yaml` (or copy its contents
   over `render.yaml` and push, then sync). Same variables, same checklist as B.2 minus nothing: it has no static site and no rewrite.
2. `CLIENT_ORIGIN` = the API's own URL (it serves the page too). `VITE_API_URL` is `/api/v1`, built into the image
   (`Dockerfile.single`).
3. Repeat C1 to C5 against the API's URL (the one origin). C1/C2/C3/C4 are same-origin with no proxy in between; C5 will show the client IP
   as seen by Render's load balancer only, which `TRUST_PROXY=1` handles.
