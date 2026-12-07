# 0015. Account lifecycle: hashed single-use tokens, a pseudonymising erase driven by an inventory

Status: Accepted   ·   Date: 2026-12-06   ·   Relates to findings AUTH-01 and DATA-02, risk R-06

## Context

Users could not recover a password or confirm an address, and could not export or delete their data. A hiring product holds personal data and needs both (DPDP, GDPR).

## Options considered

1. Delete everything that mentions the user, including audit rows. Simple, but erases the record of who did what to other people's data.
2. Soft-delete (flag the user). Leaves the personal data in place; fails the requirement.
3. Erase owned data, delete derived data, pseudonymise authored references, all driven by a typed inventory that a test keeps complete. (Chosen.)
4. For tokens: JWTs for reset links. Cannot be made single-use or revoked without a store; a hashed row can.

## Decision

- Verification and reset tokens are random, stored as SHA-256, single-use by atomic consume, short-lived, and sent in the URL fragment. Forgot-password is constant in body, status and minimum time; a hourly cap per user is silent. A reset revokes all sessions.
- Mail goes through the existing mailer with a `dev` transport (local, refused in production). No provider is added.
- Export and deletion require the password again (`403`, not `401`). Deletion refuses to orphan an organisation that still has other members (`LAST_ADMIN`).
- Deletion runs in one transaction. Audit entries stay with the actor replaced by a random id made for that deletion (not derived from the user id, so it cannot be reversed), and their metadata is cleared.
- `accountData.inventory.js` lists every User-referencing field; `accountDataInventory.test.js` fails when a model adds one that is not listed.

## Consequences

- Easier: adding a collection forces a decision about its lifecycle at test time.
- Harder: every new user-linked field needs an inventory line.
- Accepted: audit rows of one deleted user stay linkable to each other through the shared random id (not to the person); that id is not stored anywhere else. Backups, Redis cache entries and provider copies are outside the erase. Verification gates nothing yet; the decision (2026-12-07) is to gate invites and job applications only after a grace period, behind a flag that is off by default. That is future work, not built.

## Revisit when

Verification should gate invites or applications; a backup-purge process exists; the export grows past the 2000-row cap in real use.
