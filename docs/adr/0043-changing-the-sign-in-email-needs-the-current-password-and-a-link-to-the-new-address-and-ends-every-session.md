# 0043. Changing the sign-in email needs the current password and a link to the new address, and ends every session

Status: Accepted   ·   Date: 2026-12-24

## Context

`PATCH /users/me` changed the email address at once, with no password and no proof that the new mailbox belongs to the person (Phase 2 finding P2-15). The address is where "forgot password" sends its link, so whoever could change it could take the account: a stolen access token, or a laptop left unlocked, was enough, and the real owner was never told.

## Decision

1. **`POST /users/me/email` `{ newEmail, currentPassword }`.** The password is checked again (a wrong one is a 400 and nothing is sent). An address already in use is a 409, the same address is a 400. Nothing changes: a single-use token (`change_email`, valid as long as an email-verification link) is sent to the **new** address, and the old address keeps signing in. A newer request replaces the earlier pending one.
2. **`POST /auth/confirm-email-change` `{ token }`** (public: the link is opened from an email, often without a session). In one transaction: the address switches and counts as verified (the link was opened from it), **every session ends**, any other pending change is dropped. After the transaction the **old address is told** (`Your email address was changed`, naming the new one) and `auth.email_changed` is audited. A race for the address is decided by the unique index (409).
3. **Rate limit:** the `auth` tier on both routes, and at most the hourly cap of `change_email` tokens per person (the same cap and count as email verification); over it, 429.
4. **`PATCH /users/me` takes the name only.** A body with `email` is a 400, not half applied.
5. **Demo mode** refuses both routes.
6. **The profile page** shows the address read-only, with a "change" form (new address, password) that says nothing has changed until the link is opened; the link page tells the person every device was signed out and offers Sign in.

## Consequences

- Taking over an account needs the password or the old mailbox; the owner of the old address is told when it happens.
- A person who loses access to the old mailbox can still change the address while signed in, with the password.
- Every session ends on confirmation, including the one that asked: the next sign-in uses the new address.
- A verification link sent for the old address verifies nothing after the change (it already named the address it confirms).

## Revisit when

Sign-in by a second factor exists (the change should then ask for it too), or the old address should be able to undo a change for a short time.

## Enforced by

- Tests: `backend/test/integration/emailChange.test.js` (7 tests, real MongoDB, Redis and the email queue; failing output before the change is in `docs/evidence/phase3/`), `backend/test/integration/accountLifecycle.test.js`, `frontend/src/test/seeker.account.integration.test.jsx`, `frontend/src/test/auth.integration.test.jsx`, `backend/test/auditCoverage.test.js`.
