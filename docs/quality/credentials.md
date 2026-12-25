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

## A password checked, then something granted (credentialVersion)
The class: a password is checked, and something is granted later without checking that the password is still the same one. Reproduced 8 of 8: `POST /auth/reset-password` running while `POST /users/me/email` (old password) was in flight; the reset succeeded, the email-change link was created afterwards, and opening it took the account.

The fix is one number and one rule. `User.credentialVersion` (missing counts as 0) is raised in the same transaction by every password change, password reset and address change. Each of the five things granted after a password check is written in a transaction that **writes the user row and requires the version that was checked** (`credentials.stillAsChecked`), so a change running at the same moment conflicts with it: one of the two loses and the loser sees the new version and is refused, with the same answer as a wrong password.

| Granted after a password check | Where | Refused with |
|---|---|---|
| Sign-in session | `identity.service.login` | 401 as for a wrong password |
| Email-change link | `emailChange.requestEmailChange` (the link stores the version) | 400 "Current password is incorrect" |
| Password change | `identity.service.changePassword` (`setPasswordAtVersion`) | 400 "Current password is incorrect" |
| Account export | `accountData.exportAccount` (checked after the data is read, before it is released) | 403 REAUTH_FAILED |
| Account deletion | `accountData.deleteAccount` (first write of the deletion transaction) | 403 REAUTH_FAILED |

Links store the version they were issued against, and a reset or an address change is applied only at that version (`setPasswordAndConfirmMailbox`, `changeEmail`), so a link that somehow outlived a change is refused too. Test: `backend/test/integration/credentialVersion.test.js`: each of the five held just before its transaction by a hook on `transaction.run` (no sleeps), a password reset or an email change run to completion, then the grant let go; 10 cases plus a record without the field and a stale link.
