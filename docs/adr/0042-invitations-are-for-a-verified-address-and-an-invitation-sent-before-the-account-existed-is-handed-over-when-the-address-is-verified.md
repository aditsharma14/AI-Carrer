# 0042. Invitations are for a verified address, and an invitation sent before the account existed is handed over when the address is verified

Status: Accepted   ·   Date: 2026-12-24   ·   Amends [0037](0037-an-invitation-is-answered-by-the-person-it-is-for-and-only-accepting-makes-them-active.md)

## Context

ADR 0037 gave an address without an account a single-use signup link. A person who ignored the link and signed up the ordinary way (the same address, no link) never saw the invitation: it waited, unreachable, in a row only the link could spend. Separately, an invitation to an existing account was visible to, and answerable by, whoever held that account, although an account's address is only a claim until a link sent to it has been opened: anyone can type someone else's address when signing up.

## Decision

1. **Verifying an address hands over the invitations sent to it.** When an email verification link is spent, every pending, unexpired invitation (`OrgInvite`) for that address becomes an invited membership for that person (the invitation is marked `handed_over` in the same transaction, so a repeat hands over nothing twice). It then shows on the Invitations page like any other, and the administrator's pending list keeps showing it. A person already in the organization is not added twice. If the hand-over fails, verification still stands and the invitations are handed over the next time they open the list.
2. **Only a verified address sees, accepts or declines an invitation.** For an unverified account the list is empty and accept and decline are 404, the same answer as for an invitation that is not theirs. Nothing in the answer says an invitation exists. The page tells such a person that invitations appear once they confirm their email.
3. **The signup link is unchanged**: signing up with it proves the address, so the account is created verified and joins at once.
4. **Clock.** An invited membership counts its lifetime from when it was written; an invitation handed over at verification starts that clock then, and an invitation already expired or cancelled is never handed over.

## Consequences

- A person who signs up normally and verifies finds their invitations without the email link.
- An account created with someone else's address cannot read or accept invitations sent to it until the address is verified, which only its owner can do.
- Existing accounts that never verified lose sight of invitations until they do.

## Revisit when

Accounts are allowed to use the product without ever verifying, or the invitation lifetime should follow the original invitation rather than the hand-over.

## Enforced by

- Commit subject: "invitations: a person who signs up without the link finds the invitation after verifying the address, and an unverified address never sees, accepts or declines one (ADR 0042)"
- Tests: `backend/test/integration/inviteAfterVerification.test.js` (5 tests, real MongoDB), `backend/test/integration/invites.test.js` (its people now have verified addresses) and `frontend/src/test/invites.integration.test.jsx`.


## Amendment: the hand-over is audited

When verifying an address (or the next look at one's invitations) really creates an invited membership, an `invite.handed_over` audit entry is written after the commit: organization, the person whose verification did it as actor, the membership as target, and `{ role }` as metadata. It is not written when the person already belonged or was already invited, or when another request handed the invitation over first. It holds no address and no link token. Test: `backend/test/integration/inviteAfterVerification.test.js` ("the hand-over is audited").
