# 0045. Sign-in is limited per account and per address before the password is hashed, and returning devices have reserved places in the hash line

Status: Accepted   ·   Date: 2026-12-25

## Context

Three things were reproduced on the real app:

1. Login, signup and refresh shared one limit (20 per address per 15 minutes). Twenty-five people behind one office address used it up with refreshes, and then a correct password got 429 for 900 seconds.
2. There was no limit per account. 120 wrong passwords for one account from 120 addresses were all answered 401: each address was inside its own limit.
3. In a flood from many addresses (about 100 a second) the hash line was full all the time and 0 of 10 honest sign-ins got through.

## Decision

**Separate counters (finding 1).** `login`, `signup`, `refresh`, `refreshIp`, `forgot`, one per kind of email link, and `demo` each have their own Redis counter, so none can use up another's allowance. `login` counts only answers of 401 (wrong password): a correct password, a malformed request (400), a refusal (429) and "busy" (503) are taken back out. Malformed requests on login and sign-up have a counter of their own (100 per 15 minutes) that is asked only after validation has failed, so it never stands in front of a well-formed request. docs/PUBLIC-ROUTE-LIMITS.md lists every public route, its limits, what each counts and what 100 honest people on one address experience, and a test fails for a public route that has no row. A refresh whose token has a valid signature is counted against its own session (30 per 15 minutes); a refresh with no token or a bad one is counted per address at 300. The login limit per address is 100 wrong passwords per 15 minutes (it was 20, shared); an office does not reach it, and the limit per account below is what stops guessing.

**Sign-up (2026-12-25).** The first limit, 20 per address, refused 25 of 45 sign-ups from one address; campus sign-up is a main use. It is now 200 attempts per address per 15 minutes (twice a class of 100) and abuse is stopped another way: a second counter counts only the attempts that FAILED (address already taken, refused) at 60, one email is one account, the password is hashed in the shared line (strangers' places only), and a malformed request counts against the malformed limit. The cost: one address can create up to 200 accounts per 15 minutes (about 19,000 a day) as long as each attempt succeeds; each costs a hash from the strangers' places in the line, so a flood of sign-ups is slowed by the line (about 8 a second) and gets 503 beyond it, but it is not stopped. A captcha or email-first sign-up would; neither is done.

**The ceiling for all requests from one address (2026-12-25).** Every route first passes a per-address limit of 600 requests a minute. 100 people using the app on one campus address make about 6 requests a minute each, which is 600, so a lecture hall opening the dashboard together could be refused. It is now 3000 a minute (50 a second from one address). The cost: one address can send five times as many requests before it is slowed; the expensive routes have their own, much lower, limits above and per caller.

**Email links (2026-12-25).** Reset, verify, confirm-new-address and invitation links each have their own counter that counts only links that FAILED (60 per 15 minutes). A valid link is single-use and unguessable, so an office opening 100 of them uses nothing. forgot-password answers 202 for every address, so it cannot tell a real request from a made-up one: it counts all (150) and the per-account hourly limit on reset links stops mail-bombing one person. The web client ends a session only on a real 401 from the refresh call; on 429, 503, any 5xx or no answer it keeps the page and what was typed, waits for `Retry-After` (2 s, 4 s, ... when there is none; never more than 30 s) and asks again, four tries in all.

**Limits per account (finding 2), checked before the password is hashed, in Redis.** The key is made from the typed email address, whether the account exists or not, so the answers are the same for both and nothing says which accounts exist. The address typed is stored only as a hash.

- per account + address: 5 wrong passwords per 15 minutes, then that address is refused for that account;
- per account, any address: 10 wrong passwords per 15 minutes, then addresses that have **not signed in to that account before** are refused. An address "has signed in before" if a correct password for the account came from it in the last 30 days.

A refused attempt is answered 429 with `Retry-After`, is not hashed and is not counted, so it does not extend the window. The window is fixed from the first counted attempt. A correct password clears the address's count for that account.

**Reserved places in the hash line (finding 3).** Of the 24 places that may wait for a hash, the last 8 (`PASSWORD_HASH_RESERVED`) are used only by sign-ins from a device the account has seen before, and those are served first. Everyone else uses the first 16.

## The trade-off, plainly

A limit per account is a way for a stranger to annoy the owner. What is done about it:

- The owner on an address they have used before is **never** locked out by strangers at other addresses: the account-wide count only refuses addresses the account has not seen. That is the main protection.
- The owner on a **new** address (a new phone, a trip) can be refused for up to 15 minutes while someone is guessing at their account. It ends by itself. Reset-by-email is not behind this limit, and a successful reset clears that address's count for that account and remembers the address as the owner's, so the new password works at once from where the link was opened, also when the account-wide limit has been reached (2026-12-25, found on the real app: before this, the message "or reset the password" led to 429 for 898 s after a reset). The reset clears nothing else: the account-wide count stays and every other address is still a stranger's. Only someone who holds a valid, single-use link from the owner's mailbox can do it.
- A stranger who shares the owner's address (one office, one mobile carrier address) can use the 5 tries of that pair and lock the owner out of that account **from that address** for up to 15 minutes. They cannot do it to other addresses.
- A stranger can keep the new-address lock on by spending 10 attempts every 15 minutes. That costs them almost nothing; it is the price of the limit. It cannot reach known addresses.
- Guessing is held to 10 wrong passwords per account per 15 minutes from addresses the account has not seen (960 a day), and 5 from each address it has.

## Limits that count failures count only finished failures (added with the master plan, stage A)

Before: the limits on verify, reset, confirm-email-change, invitation, sign-up (failed) and login were express-rate-limit counters that add one when a request ARRIVES and take it back when it ends well. 100 people arriving together were all counted while still being answered: of 100 valid verify links 40 got 429 with Retry-After 900, of 100 sign-ups 40, of 140 correct sign-ins 29 to 40 (reproduced by test/integration/publicRouteParallel.test.js before the change).

Now (`failureLimit` in middleware/authLimits.js):
- On arrival the count of FINISHED failures is read, not added to. At the limit the request is 429 with Retry-After for the rest of the window.
- A separate cap on requests being answered at the same time for one address (`IN_FLIGHT_MAX` = 200, above the largest honest burst measured, 140 correct sign-ins) is 503 BUSY with Retry-After 2. It frees itself when the answer ends.
- When the answer ends, a failure adds one. A client that disconnects before the answer counts as a failure (otherwise a flood that hangs up at once would never be counted); an honest person who closes the tab mid-request spends one of 60.
- **The most a burst of WRONG requests gets answered is the limit plus the requests in flight when it was reached: at most 60 + 200 for a link, 100 + 200 for wrong passwords.** After that the window is closed. Per-account sign-in limits (above) are atomic and unaffected: a parallel burst of wrong passwords for one account stops at 5.
- The in-flight count is per API instance; the failure count is shared through Redis.

## When the hash line is full the browser waits and tries again by itself

Before: 100 sign-ups, 30 at once: 81 got 503 BUSY and stopped there. Now sign-up, sign-in and password reset (frontend/src/shared/api/busyRetry.js): on BUSY the browser waits Retry-After plus a random delay (up to Retry-After times the attempt number, at most 30 s), shows "Busy, trying again…", and sends the same request again, up to 6 tries; any other answer goes to the page at once. BUSY is sent before the server writes anything (the hash comes before the user is created and before the reset link is spent), and one call has one request in flight, so nothing is sent twice. A sign-up the server answered BUSY is taken out of the address's sign-up count (it did nothing and comes back), otherwise the people who waited longest spent the allowance: the first measurement had 6 of 100 refused with 429 at 206 requests.
Measured (test/integration/busyRetryClient.test.js, real API and Redis, default limits, 100 people on one address, evidence in the test output): all 100 got in both times. All 100 at once: 221 requests sent, the last one in after 14.7 s. 30 at a time: 122 requests, the last one in after 11.7 s. The hash line's speed (about 8 a second) puts the floor near 12 s for 100 people.

## Corrections to what this ADR said before

- "100 honest people on one address" was tested one after another only. Every public route is now also run with the same 100 people at the same moment (test/integration/publicRouteHonest.test.js, one row of backend/public-route-limits.json each). That is how the failure-counting limits above were found to refuse 40 of 100.
- The refusal of an attempt that is "busy" is not an attempt: sign-up takes it out of the count (see above).

## Clients that leave (fixes a regression in the failure counter above)

What went wrong: `failureLimit` awaited the counter and only then registered its 'close' handler. A client that left during that wait had already fired 'close', so its place in the in-flight cap was never given back and its failure never counted. 400 wrong logins that hung up left one address answering 503 BUSY to a correct password until the process restarted (test/integration/disconnects.test.js: 136, 232 and 242 places still held before the fix, 0 after). The sign-in guard had the same shape: it settled only on 'finish', which never fires for a client that has gone, so a correct password whose connection was lost stayed counted as a wrong one (5 of 5 pair attempts used by 12 correct logins before, none after).

Now (lib/atAnswer.js): the place is taken before the first await and given back exactly once, on the first of: the answer, the client leaving, a refusal by the limit itself. The listeners are registered before any await. The answer is observed by wrapping `res.end`, so it is seen also when nobody will read it ('finish' is not).

**What a disconnect counts as: nothing by itself. What counts is the answer the request really gets.**
- A client that leaves BEFORE the work starts (while the counter is read, while waiting in the hash line) gets no work (no hash is started for it: `CLIENT_GONE`, 499) and counts nothing, and the sign-in guard gives its attempt back.
- A client that leaves AFTER the work started still has its answer counted when the work ends: a wrong link is a wrong link, a wrong password stays counted, a correct one counts as correct.
- Why not "every disconnect is a failure": one person on a bad mobile connection, or a campus with 100 of them, would use up the address's 60 failures by walking around. Why not "ignore the answer of a gone client": a flood could hide wrong guesses by hanging up. Choosing the real answer closes both. **Cost:** a flood that hangs up before the work starts is never counted, but it costs the server only reading the request: no hash, no database. A flood that hangs up AFTER the work started is counted in full.
- The place is given back when the client leaves, not when the (useless) work ends, so a hung-up flood cannot hold the cap. The work already started still runs to its end: bounded by the hash line (3 at a time, 24 waiting) and by the request timeout.

Redis slow or down: the read of the counter waits at most 1000 ms (a choice, not a measurement: not longer than a request already waits in the hash line) and then lets the request through unchecked, like every other limit here; a failing read lets it through at once (test/redisRateLimitStore.test.js, test/failureLimit.unit.test.js). The write of a failure is never waited for.
Two API instances (test/integration/twoInstances.test.js, real Redis): failures are shared (30 on each close the window on both); the cap is per instance (each lets in its own 200 at once, 400 in flight across two).

Same pattern looked for everywhere (a listener added after an await; a place, count or record kept only on 'finish'), `grep` of every res.on / res.once in src:
- middleware/authLimits.js (failureLimit): broken, fixed.
- modules/identity/signInGuard.js: settled on 'finish' after an await: broken, fixed (see above).
- middleware/orgFairShare.middleware.js: registered its release after an await, so a client that left during the quota count took a place nothing gave back (test/clientLeaves.unit.test.js: fixed).
- middleware/auditMutations.js: recorded on 'finish' only, so a mutation that succeeded for a client that had left was never audited (fixed, same test file).
- lib/metrics.js: counted on 'finish' only, so requests of clients that left were missing from the request metrics (fixed).
- ai/client/sseStream.js: aborts the stream on 'close': correct.
- middleware/idempotency.middleware.js: stores the answer by wrapping `res.json`, independent of the socket: correct.

## What remains

- **A flood of attempts for many different accounts is not stopped by any per-account limit**, because each account sees one try. They still reach the hash. The flood fills the 16 places that strangers may use, and strangers (including real people on a new device) then get 503 with `Retry-After`. The reserved places protect returning devices only (measured: 1 of 10 before, 10 of 10 after; `docs/evidence/quality/flood-honest-signins.txt`).
- A person on a new device during such a flood waits or is told to try again.
- "Returning device" means the same account and the same address (as the server sees it behind `TRUST_PROXY`). A phone that changed networks counts as new. An attacker who owns accounts can make addresses "returning" and use the reserved places; it needs one real account per address and a real password, and each pair still has 5 wrong tries.
- The machine's hashing speed (about 8 a second on 3 threads) is the ceiling. A larger flood needs more hash capacity or a proof-of-work/captcha in front of sign-in; neither is done.

## Revisit when

A real flood is seen in production, the share of honest sign-ins from new devices matters, or sign-in gets a device cookie (a better "returning" signal than an address).

## Enforced by

- Tests: `backend/test/integration/authLimits.test.js` (the real routes and Redis: 60 people on one address for a simulated hour; 120 addresses against one account; the owner on a known and a new address; unknown accounts; expiry on every key), `backend/test/integration/floodHonestSignIns.test.js`, `backend/test/passwordHash.test.js`, `frontend/src/shared/api/axiosClient.test.js`.
