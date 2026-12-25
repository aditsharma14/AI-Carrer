# 0045. Sign-in is limited per account and per address before the password is hashed, and returning devices have reserved places in the hash line

Status: Accepted   ·   Date: 2026-12-25

## Context

Three things were reproduced on the real app:

1. Login, signup and refresh shared one limit (20 per address per 15 minutes). Twenty-five people behind one office address used it up with refreshes, and then a correct password got 429 for 900 seconds.
2. There was no limit per account. 120 wrong passwords for one account from 120 addresses were all answered 401: each address was inside its own limit.
3. In a flood from many addresses (about 100 a second) the hash line was full all the time and 0 of 10 honest sign-ins got through.

## Decision

**Separate counters (finding 1).** `login` (wrong passwords only: a correct one is taken back out of the count), `signup`, `refresh` and `refreshIp` each have their own Redis counter, so none can use up another's allowance. A refresh whose token has a valid signature is counted against its own session (30 per 15 minutes); a refresh with no token or a bad one is counted per address at 300. The login limit per address is 100 wrong passwords per 15 minutes (it was 20, shared); an office does not reach it, and the limit per account below is what stops guessing. The web client ends a session only on a real 401 from the refresh call; on 429, 503, any 5xx or no answer it keeps the page and what was typed, waits for `Retry-After` (2 s, 4 s, ... when there is none; never more than 30 s) and asks again, four tries in all.

**Limits per account (finding 2), checked before the password is hashed, in Redis.** The key is made from the typed email address, whether the account exists or not, so the answers are the same for both and nothing says which accounts exist. The address typed is stored only as a hash.

- per account + address: 5 wrong passwords per 15 minutes, then that address is refused for that account;
- per account, any address: 10 wrong passwords per 15 minutes, then addresses that have **not signed in to that account before** are refused. An address "has signed in before" if a correct password for the account came from it in the last 30 days.

A refused attempt is answered 429 with `Retry-After`, is not hashed and is not counted, so it does not extend the window. The window is fixed from the first counted attempt. A correct password clears the address's count for that account.

**Reserved places in the hash line (finding 3).** Of the 24 places that may wait for a hash, the last 8 (`PASSWORD_HASH_RESERVED`) are used only by sign-ins from a device the account has seen before, and those are served first. Everyone else uses the first 16.

## The trade-off, plainly

A limit per account is a way for a stranger to annoy the owner. What is done about it:

- The owner on an address they have used before is **never** locked out by strangers at other addresses: the account-wide count only refuses addresses the account has not seen. That is the main protection.
- The owner on a **new** address (a new phone, a trip) can be refused for up to 15 minutes while someone is guessing at their account. It ends by itself. Reset-by-email is not behind this limit and still works.
- A stranger who shares the owner's address (one office, one mobile carrier address) can use the 5 tries of that pair and lock the owner out of that account **from that address** for up to 15 minutes. They cannot do it to other addresses.
- A stranger can keep the new-address lock on by spending 10 attempts every 15 minutes. That costs them almost nothing; it is the price of the limit. It cannot reach known addresses.
- Guessing is held to 10 wrong passwords per account per 15 minutes from addresses the account has not seen (960 a day), and 5 from each address it has.

## What remains

- **A flood of attempts for many different accounts is not stopped by any per-account limit**, because each account sees one try. They still reach the hash. The flood fills the 16 places that strangers may use, and strangers (including real people on a new device) then get 503 with `Retry-After`. The reserved places protect returning devices only (measured: 1 of 10 before, 10 of 10 after; `docs/evidence/quality/flood-honest-signins.txt`).
- A person on a new device during such a flood waits or is told to try again.
- "Returning device" means the same account and the same address (as the server sees it behind `TRUST_PROXY`). A phone that changed networks counts as new. An attacker who owns accounts can make addresses "returning" and use the reserved places; it needs one real account per address and a real password, and each pair still has 5 wrong tries.
- The machine's hashing speed (about 8 a second on 3 threads) is the ceiling. A larger flood needs more hash capacity or a proof-of-work/captcha in front of sign-in; neither is done.

## Revisit when

A real flood is seen in production, the share of honest sign-ins from new devices matters, or sign-in gets a device cookie (a better "returning" signal than an address).

## Enforced by

- Tests: `backend/test/integration/authLimits.test.js` (the real routes and Redis: 60 people on one address for a simulated hour; 120 addresses against one account; the owner on a known and a new address; unknown accounts; expiry on every key), `backend/test/integration/floodHonestSignIns.test.js`, `backend/test/passwordHash.test.js`, `frontend/src/shared/api/axiosClient.test.js`.
