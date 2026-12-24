# 0040. The last active administrator cannot be removed, and two removals at once are serialized on the organization

Status: Accepted   ·   Date: 2026-12-23

## Context

`DELETE /organizations/members/:id` deleted the membership with no check, so an administrator could remove the last administrator, themselves included, and leave an organization nobody could manage. Deleting an account already refused to leave an organization without an administrator, but by a read-then-write that two administrators deleting themselves at the same moment could both pass. The team page removed a person with one click.

## Decision

1. **Removing a member runs in one transaction that first writes the organization** (`membershipRevision`, a counter nobody reads). Two removals at once both write that document, MongoDB reports a write conflict on the second, the driver runs it again after the first has committed, and its count of the other active administrators is then the real one. No lock service and no new dependency.
2. **Inside the transaction:** a membership that is not in this organization (or does not exist) removes nothing, answers 204 as before and writes no audit entry; removing an **active** administrator when there is no other **active** administrator is a 409 `LAST_ADMIN`, changing nothing; invited and suspended administrators do not count as someone left. Any other member, and an administrator while another is left (themselves included), can be removed. The audit entry `member.removed` is written after the commit.
3. **Account deletion uses the same write** on every organization the person belongs to, before it reads who else is there, so two administrators deleting their accounts at once also leave one.
4. **The screens ask first:** removing anyone opens a confirmation that names the person; the answer from the server (for example the last-administrator message) is shown as it is.
5. **The audit log has a page** for administrators (`/app/audit-log`, the existing `GET /audit-log`): newest first, who, what, to what, with a filter by action and "Load more". It is in the menu of an administrator only, and the route sends everyone else away; the server refuses them anyway.

## Consequences

- Concurrent removals in one organization are serialized; they are rare, so the cost is a retry.
- The last administrator can leave only by making someone else an administrator first. A role can be changed since ADR 0041, which applies the same guard to demoting the last administrator.

## Revisit when

Removing a member must also end their sessions in that organization at once, or a role can be changed (the same guard applies to demoting the last administrator).

## Enforced by

- Commit subject: "team: the last active administrator cannot be removed, including by two removals or two account deletions at once; removing anyone asks first; administrators can read the audit log (ADR 0040)"
- Tests: `backend/test/integration/teamRemoval.test.js` (7 tests, real MongoDB; includes two removals and two account deletions at the same moment) and `frontend/src/test/team.audit.integration.test.jsx` (5 tests).

## Amendment: the actor is checked under the same lock

`requirePermission` reads the caller's role before the transaction. An administrator who was being demoted or removed at that moment had passed it, and their request ran after the demotion committed: demoted administrators promoted themselves back (20 of 20 in the reported run), and an administrator being removed still promoted someone else (12 of 15). Fixed in `identity/orgManage.js` (`asManager`): every `org:manage` write (removal, role change, invite, cancel an invitation, organization settings) runs in one transaction that takes the organization lock, loads the ACTOR's membership, and answers 403 with nothing written unless it is active and its role still holds `org:manage` by the permission table (`roleHasCapability`, not a role name). Of two requests at once the second runs again after the first has committed and sees its result. An administrator can still demote or remove themselves while another active administrator exists. Two administrators removing each other at once: exactly one remains, the other gets 403. The invitation rule that followed is the next amendment (invitations are withdrawn when their sender loses `org:manage`). Tests: `backend/test/integration/actorLockOrg.test.js` (13 tests, real MongoDB; the forced-order ones hold the first transaction open between its write and its commit).

## Amendment: an invitation does not outlive the administrator who sent it

When a person loses `org:manage` in an organization (demoted, removed, or their account is deleted; there is no suspend path in the application), the pending invitations they sent there are withdrawn in the SAME transaction, under the same organization lock: their signup links (`OrgInvite`) become `cancelled` and their invited memberships are deleted (`identity/inviteWithdrawal.js`). An invitation another administrator has since re-sent was rewritten with that administrator as its sender, so it is not found and stays. `invite.withdrawn` is audited after the commit with the roles and a count, never an address or a link. Accepting an invitation, signing up with a link and handing an invitation over to a verified address take the same lock and read the invitation again inside their transaction, so each either commits before the demotion or finds the invitation gone (404 or 400). Before this, a signup link for an administrator role stayed valid after its sender was demoted, and an administrator who invited their own second address as `org_admin` could be demoted and then use the link. The team page's confirmation dialogs say how many invitations will be withdrawn. Tests: `backend/test/integration/inviterLosesManage.test.js` (15, real MongoDB, with forced-order cases for sign-up, accept and hand-over), `frontend/src/test/team.withdrawNote.integration.test.jsx`. What is not covered: an invitation that was already accepted or used before the demotion stands (the person is a member); it is then an ordinary member to remove or demote. A guard test (`backend/test/orgManageGuard.test.js`) fails for any new write route that needs `org:manage` and does not go through `asManager`.
