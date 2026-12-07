# Data lifecycle: account recovery, export and deletion

Decision record: [ADR 0015](adr/0015-account-lifecycle.md). Findings: AUTH-01, DATA-02. Risk: R-06. Tests: `backend/test/integration/accountLifecycle.test.js` (real MongoDB, all three CI modes), `accountToken.test.js`, `accountDataInventory.test.js`.

## Tokens (verification and reset)

- A token is `<userId>.<43 characters of base64url>`: 32 random bytes. Only the SHA-256 of the secret is stored (`AccountToken`), with the purpose (`verify` or `reset`), the address it was issued for, an expiry (verify 24 h, reset 30 min) and a TTL index.
- Single use: `consume` is one atomic `findOneAndUpdate` on `usedAt: null`, so two simultaneous uses spend it once. A purpose mismatch, a wrong user id, a tampered secret and an expired token all give the same `400 INVALID_TOKEN`.
- Issuing a new reset link spends the older unused ones. A successful reset spends the rest, sets the password, marks the mailbox confirmed, **revokes every session** (so access tokens stop working too) and sends a "password changed" mail.
- Links put the token after `#`, so it is not sent to the server in a request line or written to access logs; the pages read it and clear the fragment.
- `POST /auth/forgot-password` answers `202` with a constant body whether or not the address exists, and takes at least `AUTH_TOKEN_RESPONSE_FLOOR_MS` (250 ms default) either way. At most `ACCOUNT_TOKEN_MAX_PER_HOUR` (3) links per user and purpose per hour; over the limit nothing is sent and the answer does not change.
- Mail goes through the EMAIL queue and `lib/mailer.js`. Transports: `log` (default, masked, no body), `smtp`, and `dev` (keeps messages in memory and logs the body locally). `dev` is refused when `NODE_ENV=production`, because it logs reset links.

## Export

`POST /users/me/export` with `{ password }`. Re-authentication failure is `403 REAUTH_FAILED` (not 401, so the client does not sign the user out). The body has format `ai-career-account-export/1`: profile, memberships, resumes and versions, goals, coaching sessions, reports, recommendations, mock interviews, notifications, agent runs, the user's applications and match results, uploaded-file metadata, and AI job records. Lists are capped at 2000 rows each. It excludes password and token hashes, vectors and other people's ids; embeddings appear as a count only.

## Deletion

`DELETE /users/me` with `{ password, confirm: "DELETE" }`.

| Kind | Rule |
|---|---|
| Owned (`OWNED` in `accountData.inventory.js`) | Deleted: resumes, goals, sessions, notifications, agent runs, applications and match results as candidate, uploaded files, AI job rows, memberships, auth sessions, account tokens. |
| Derived (`DERIVED`) | Resume versions and embeddings are deleted with the resume, in the candidate's organisation. Nothing of the user stays in the vector store. |
| Authored (`AUTHORED`) | Kept but pseudonymised: `createdBy`, `invitedBy`, status-history `by` and `AuditLog.actorUserId` become one random id generated for that deletion (kept nowhere else), and audit `metadata` for the user's entries is nulled (it can hold text and addresses). The trail stays and no longer names the person. |
| Queued work | Queued AI jobs and EMAIL jobs for the user are removed from BullMQ. |
| Last admin | Refused with `409 LAST_ADMIN` and the organisations concerned while any other member (active, invited or suspended) remains. A sole admin of an organisation with no other members erases that organisation. A non-last admin and a plain member simply leave. |
| Other tenants | Untouched: every query carries the `orgId` or an explicit `allowCrossTenant` with the user id; `applicantCount` on jobs is decremented. |

All database writes run in one transaction. Queue purge and the audit entry happen after it.

`accountDataInventory.test.js` fails when any model gains a reference to `User` that is not listed in the inventory, so a new collection cannot silently escape deletion.

## Known limits

- A job that is already running when the user is deleted may finish and write a result; its AiJob row is gone, so `runAiJob` skips the write, but the provider call is not recalled.
- Redis AI-response cache entries expire by TTL and are not purged by user.
- Backups keep deleted data until they rotate; AI providers' copies are outside this system (R-28).
- Email verification gates nothing yet. Decision (2026-12-07): it will gate **sending invites to an address and applying to jobs, only after a grace period** (for example 7 days from signup), controlled by a flag that is **off by default**. Neither the flag nor the gate exists yet; until both are built and tested, an unverified address can sign in, apply and be invited.
- Signup still answers `409` for an existing address (AUTH-02 remainder).
- Export is capped at 2000 rows per list.
