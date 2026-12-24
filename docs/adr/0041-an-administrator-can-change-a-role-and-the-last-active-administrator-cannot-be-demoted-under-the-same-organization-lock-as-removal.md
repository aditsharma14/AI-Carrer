# 0041. An administrator can change a role, and the last active administrator cannot be demoted, under the same organization lock as removal

Status: Accepted   ·   Date: 2026-12-24

## Context

The last-administrator refusal told people to "make someone else an administrator first", but no route changed a role: the only way to add an administrator was to invite a new person. ADR 0040 named this as the gap.

## Decision

1. **`PATCH /organizations/members/:membershipId` with `{ role }`**, for administrators (`org:manage`). The role is one of the team roles (`org_admin`, `recruiter`, `hiring_manager`, `interviewer`); `seeker` is a person's own account, not a team role, and is refused with 400. Answers the member as the member list shows it.
2. **The same lock as removal:** one transaction that first writes the organization's revision (`organizationRepository.lockMembership`). Two demotions, or a demotion and a removal, at once conflict there; the second runs again after the first has committed and counts the administrators that are really left. Demoting an **active** administrator when no other **active** administrator exists is a 409 `LAST_ADMIN`, changing nothing, themselves included. Invited and suspended administrators do not count.
3. **What is a member:** a membership in this organization that is not an invitation. Another organization's membership, a missing one, and an invitation answer 404 (an invitation's role is the inviter's to set, by inviting again).
4. **Setting the role a member already has** is a 200 that writes nothing and no audit entry. A real change writes `member.role_changed` with `from` and `to` after the commit.
5. **Effective on the member's next request:** the cache is cleared AFTER the transaction has ended, in a `finally` (`membershipCache.clearAfter`), so an error or an unknown commit result clears it too. It was first cleared inside the repository write, before the commit; a request from the demoted administrator in that gap read the old, still committed role, cached it again, and could then promote themselves back (reproduced by `membershipCacheCommit.test.js`). The cache also counts invalidations, and a load that began before one returns its value to its own caller but does not store it. Every path that writes a membership (sign-up, accepting an invitation, role change, removal, account deletion) clears the same way. Another API instance is NOT cleared: it can honour the old role for up to the cache TTL (`TENANT_CACHE_TTL_MS`, default 10 s).
6. **The Team page** shows administrators a role selector on every row (the badge for everyone else). Choosing a role does not save it: a dialog names the member, the role they have and the role chosen (stronger wording for an administrator being demoted and for one's own role), and only "Change role" sends it; Cancel and Escape send nothing and the select shows the member's real role. The request carries `expectedRole`, the role the dialog named; if the member's role is different by then the server answers 409 `STALE_EDIT` with the current role and changes nothing. `expectedRole` is optional, so older clients work as before. A refused change shows the server's answer and the list is read again.

## Consequences

- Concurrent role changes and removals in one organization are serialized; they are rare, so the cost is a retry.
- The member's open sessions are not ended: their role is read from the membership on every request, so the lower role applies at once, and nothing else about the session needs to change.
- Another API instance can honor the old role for at most the cache TTL.

## Revisit when

A role must also be changeable by a delegated "people manager" who is not an administrator, or a change must end a person's sessions.

## Enforced by

- Commit subject: "team: an administrator can change a member's role; the last active administrator cannot be demoted, including by a demotion and a removal at once (ADR 0041)"
- Tests: `backend/test/integration/teamRoleChange.test.js` (10 tests, real MongoDB; includes two demotions and a demotion with a removal at the same moment, and the next request after a demotion with the cache on) and `frontend/src/test/team.audit.integration.test.jsx`; `backend/test/integration/membershipCacheCommit.test.js` (a request in the gap between the write and the commit, the cache on, on each write path) and `backend/test/membershipCacheRace.test.js`.

## Amendment: the actor is checked under the same lock

`requirePermission` reads the caller's role before the transaction. An administrator who was being demoted or removed at that moment had passed it, and their request ran after the demotion committed: demoted administrators promoted themselves back (20 of 20 in the reported run), and an administrator being removed still promoted someone else (12 of 15). Fixed in `identity/orgManage.js` (`asManager`): every `org:manage` write (role change, removal, invite, cancel an invitation, organization settings) runs in one transaction that takes the organization lock, loads the ACTOR's membership, and answers 403 with nothing written unless it is active and its role still holds `org:manage` by the permission table (`roleHasCapability`, not a role name). Of two requests at once the second runs again after the first has committed and sees its result. An administrator can still demote or remove themselves while another active administrator exists. Two administrators removing each other at once: exactly one remains, the other gets 403. The unchanged rule: an invitation already sent is NOT withdrawn when its sender is demoted or removed (`backend/test/integration/inviterDemotedCharacterization.test.js` pins this; a rule is proposed, not applied). Tests: `backend/test/integration/actorLockOrg.test.js` (13 tests, real MongoDB; the forced-order ones hold the first transaction open between its write and its commit).
