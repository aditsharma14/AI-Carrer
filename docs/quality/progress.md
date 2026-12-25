# Progress: master plan (see PLAN-MASTER.md)

Started 2026-12-25 at HEAD 10634d6. Usage at start: not readable from here (no usage meter in this session); budget is tracked by amount of work, see the final report.

| Item | Status | Commit | Run ids | Next |
|---|---|---|---|---|
| 1 links outlive password/email change | done | see git log "master plan item 1" | | |
| 2 credential table | done | pending push | | |

## Decisions
- **NEW-4 (an invitation to an already-registered address cannot be previewed until the person confirms their email): kept as it is, not built.** An invitation names the organization that sent it, the role offered and who sent it. Anyone can register an account with someone else's address, and until the mailbox is proven that account is not that person's; showing the invitation to it would tell a stranger which organizations are trying to hire or onboard the address owner, and it could be accepted by the wrong person (acceptance is already refused for the same reason, `orgInvite.service.accept`). The cost of the rule is one extra click for the real owner (the Invitations page says why and offers the verification mail). A preview limited to "an organization invited you" would be small to build but would still confirm that the address has pending business, so it was not built.
