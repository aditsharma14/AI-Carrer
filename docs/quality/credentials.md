# Credentials against events (master plan item 2)

Rows are what a person can hold; columns are what can happen. Cell: **dies** (must end, and does, with the test) or **lives** (must keep working, and does).
Tests: L = `backend/test/integration/accountLinks.test.js`, T = `credentialTable.test.js` (same folder), A = `accountLifecycle.test.js`, E = `emailChange.test.js`, R = `teamRemoval.test.js`, C = `teamRoleChange.test.js`, I = `inviterLosesManage.test.js`, G = `backend/test/agentToolCallback.test.js`.

| Credential | Password reset | Password change | Email change | Removed from an org | Demoted in an org | Account deleted |
|---|---|---|---|---|---|---|
| Access token (JWT naming a session) | dies (A, L) | dies (T) | dies (E) | lives for the account; the org's data is refused on the next request, the role and membership are read live (T) | lives; the new role applies on the next request (T, C) | dies (T) |
| Refresh token (cookie) | dies (A) | dies (T) | dies (E) | lives (T) | lives | dies (T) |
| Verify-email link | dies (L) | dies (L) | dies (L) | lives (account link) | lives | dies (T) |
| Reset-password link | dies (it is spent by the reset; any other dies, L) | dies (L) | dies (L) | lives | lives | dies (T) |
| Change-email link | dies (L) | dies (L) | dies (spent, L) | lives | lives | dies (T) |
| Invitation to an existing account (pending membership, bound to the person) | lives | lives | lives (it is bound to the person, not to the address) | n/a: it is withdrawn if the inviter is removed or loses the right to invite (I) | same (I) | withdrawn with the account (A) |
| Invitation link for an address with no account | lives | n/a | n/a | n/a | n/a | n/a |
| Agent run token (10 minutes at most) | lives until it expires; it names a run and the role is read live on every call (G) | lives (same) | lives (same) | dies: no active membership means every tool is refused (G) | follows the live role (G) | dies: the run's user is gone and no membership exists (G) |

Decisions:
- The three account links (verify, reset, change address) are one family: any password or address change ends all of them (`credentials.js`, one function, run inside the transaction that makes the change). Before this, a link of another kind survived, so a link in a mailbox the owner had stopped trusting could still lock them out or change the address.
- An invitation bound to a person is not an account credential: it grants nothing until the person accepts it with a signed-in session, so a password change does not need to end it.
- The agent run token is a bearer for at most 10 minutes. It cannot outlive a removal or a demotion because it carries no role.
- There are no long-lived API keys in this app; the only other bearer is the service-to-service secret (not a person's credential).
