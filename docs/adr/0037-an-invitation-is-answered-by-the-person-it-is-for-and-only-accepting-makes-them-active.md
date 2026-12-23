# 0037. An invitation is answered by the person it is for, and only accepting makes them active

Status: Accepted   ·   Date: 2026-12-23

## Context

`inviteMember` saved a membership with status `invited`, `resolveTenant` accepts only `active`, and nothing ever changed one into the other (`membership.repository.updateStatus` had no caller): nobody invited could ever join. An address with no account got nothing at all, a gap the code named in a comment. The two answers also differed in one visible way: inviting a current member returned a conflict, which told an administrator who has an account.

## Decision

1. **An address with an account** gets a membership with status `invited`, tied to that account. The person lists their own invitations (`GET /invites`), accepts (`POST /invites/:id/accept`) or declines (`POST /invites/:id/decline`). Accepting is one compare-and-set from `invited` to `active` whose filter holds the person's id, the status and the expiry, so another person's invitation, an expired one, an answered one and two accepts at once all end the same way: exactly one succeeds and the rest are "not found". Declining deletes the row. An invitation is valid for `INVITE_TTL_MS` (7 days) from the time it was sent or last re-sent.
2. **An address with no account** gets an `OrgInvite` and a signup link, `/signup#invite=<inviteId>.<secret>`. The secret is 32 random bytes; only its sha256 is stored (the rule account tokens already follow), and the link carries the token after the `#` so it does not reach a server log. Signing up with it spends the invitation inside the sign-up transaction (a compare-and-set on the hash, `pending` and not expired), creates the account and its own workspace as before, and adds an **active** membership at the invited role. The address must be the one invited; opening the link proves the mailbox, so the account starts with a verified email. Every way a link can fail (malformed, unknown, used, cancelled, expired, another address) gives the same 400 `INVALID_TOKEN`, and a failure rolls the whole sign-up back.
3. **The inviter gets one answer.** `POST /organizations/invites` answers 201 with the same body for an address with an account, one without, a current member and themselves; the last two create nothing. Inviting an address again replaces its pending invitation (a new link, role and expiry) instead of adding another; a partial unique index makes two invites at once one row.
4. **What an administrator sees** (`GET /organizations/invites`) is address, role and times, the same fields for both kinds, so the list does not say who has an account. The team list no longer includes invited people. An administrator cancels either kind with `DELETE /organizations/invites/:id` (only a pending one, only in their own organization); a removed or cancelled link is dead at once.
5. **Audit**: `member.invited` (as before), `invite.accepted`, `invite.declined`, `invite.cancelled`.
6. `updateStatus`, which never had a caller, is gone; `acceptInvited` is the one place an invited membership becomes active.

## Consequences

- An invited member can become active, in the browser, with or without an account first.
- A person who registered normally after the link was sent cannot use the link (their address now has an account, so the sign-up is refused); an administrator invites the address again and it becomes an in-app invitation.
- Old `invited` rows written before this change keep working as invitations: they have an `updatedAt`, so those younger than 7 days show up for their owner and the rest are ignored (and listed nowhere).
- No limit on how many invitations an organization may send; the email is the only cost. Listed in `docs/KNOWN_LIMITATIONS.md`.

## Revisit when

An organization needs bulk invites or a sent-invitation limit, or the invitation should survive an address change on the account.

## Enforced by

- Commit subject: "invites: an invited person lists, accepts or declines their own invitation and only accepting makes them active; an address with no account gets a single-use, expiring, hashed signup link; the inviter gets one answer; an administrator can cancel either kind (ADR 0037)"
- Tests: `backend/test/integration/invites.test.js` (17 tests, real MongoDB and Redis: another person's invitation, expired, reused, cancelled and wrong-address links, two accepts and two sign-ups at once, one answer for the inviter, cross-organization cancel) and `frontend/src/test/invites.integration.test.jsx` (8 tests).
