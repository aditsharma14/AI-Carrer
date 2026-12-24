# Phase 3 re-walk (2026-12-25)

**What was run.** The production build of the frontend at `4e06df0`, served by the API on port 4100, with the worker in the same process, against the integration MongoDB (database `ai_career_phase3`, fresh) and Redis; Mailpit for mail. AI provider and embeddings: the **stub** (canned answers, no real model). Every person and address is synthetic (`@p2.example.com`). One Windows 11 machine. Chromium (Playwright 1.65) for the full walk, Firefox 159 for the second pass. Roles: seeker, recruiter, hiring manager, administrator, interviewer. Widths: 1280 px and 360 px. Keyboard: a Tab pass on every role (reachable controls, visible focus ring), plus the role-select-by-keyboard check.

**How.** The Phase 2 steps were repeated one by one from `harness/` (copies of the Phase 2 scripts, adjusted only where the screen was meant to change: the invited signup has no workspace or role field, a role change now needs a button, the app opens in the organization just joined). Output of every script is in `harness/out-*.txt`; route walks are `harness/walk-*.json` and `harness/out-walk-*.txt`. Screenshots cited below are in `shots/`; the "before" screenshots are in `../phase2/shots/`.

**One honest limit.** The interviewer role can no longer be given through the app (P2-04), so the interviewer was made by changing a membership row in the test database (`harness/setint.js`).

## One row per finding

| ID | Status | Failed before the fix (saved output) | Commit | Before | After |
|---|---|---|---|---|---|
| P2-01 | fixed | `p2-01-contract-before.txt` (every page's request checked against the API's validators) | c3e183e | `../phase2/shots/admin-1280-_app_jobs.png` | `shots/rw-admin-1-jobs.png` (list loads, open filter works: `out-rw-misc.txt`) |
| P2-02 | fixed for 12 of 14 probed actions; 2 probes did not prove it | `p2-02-mutation-errors-before.txt` | 2c74b50 | `../phase2/shots/fail-3-500.png` | `shots/fail-3-500.png`; `out-silent.txt`: invite, org settings, profile, password, publish, draft, update job, close job, run matching, manual resume, upload resume, mock interview all show "Something went wrong on our side. Try again." (delete resume showed only its confirm dialog; the skill-gap probe's URL pattern did not match; both are covered by `mutationErrors.test.jsx`, not by this walk) |
| P2-03 | **partly fixed** | `p2-03-org-opens-before.txt` | 87af6fe | `../phase2/shots/recruiter-1280-_app_dashboard.png` | `shots/p203-new-1-landed.png`: invited person lands in the organization with "You joined ... You are now working in it." **Not fixed: NEW-1 below** (login on a browser that has never seen the person opens the personal workspace) |
| P2-04 | fixed (feature not built, OBS-I1) | `frontend/src/test/interviewer.page.test.jsx`, `backend/test/integration/teamRoleChange.test.js` (commit 5a48202) | 5a48202 | `../phase2/shots/interviewer-1280-_app_jobs.png` | `shots/rw-interviewer-1-dashboard.png`: one honest page, no 403 pages in the route walk (`out-walk-interviewer-1280.txt`) |
| P2-05 | fixed | `p2-05-feedback-space-before.txt` | 02d7091 | `../phase2/shots/fab2-1-bottom.png` | `shots/fab2-1-bottom.png`: Publish, Save as draft, Save changes, Log out of all devices all receive the click at 360 px (Chromium `out-fab2.txt`, Firefox `out-firefox.txt`) |
| P2-06 | fixed | `p2-06-07-11-drafts-before.txt` | 87af6fe | `../phase2/shots/removed-hm-1-after-publish.png` | `shots/rm2-hugo-1-after-publish.png` (message "You are no longer a member of ...", other workspace opened); `shots/rm2-hugo-2-restored.png` (invited back, the form text is back with "Restored what you had typed here last time") |
| P2-07 | fixed | same file | 87af6fe | `../phase2/shots/exp-1-expired.png` | `shots/exp-1-expired.png`: "Your session ended, so you were signed out ... Text you had typed ... is kept on this device" (`out-fail.txt`); drafts removed on sign-out (`out-mid2.txt`: 0 left) |
| P2-08 | fixed | `p2-08-needs-resume-before.txt` | 80c5170 | `../phase2/shots/seeker-j-_app_job-matching.png` | `shots/p208-2-job-matching.png`: "Upload a resume first" with a link |
| P2-09 | fixed | `p2-09-s1-visible-actions-before.txt` | 2ad195f | `../phase2/shots/roles-recruiter-1-team.png` | `shots/rw-recruiter-1-admin-job.png` (no Edit, no Close on another person's job), `shots/rw-recruiter-3-org-settings.png` (read-only, "Only an administrator can change these settings"), `shots/rw-recruiter-5-own-job.png` (own job: Edit and Close shown); `out-rw-roles.txt` |
| P2-10 | fixed | `p2-10-unranked-before.txt`, `p2-10-unranked-ui-before.txt` | d9debc9 | `../phase2/shots/admin-cand-2-candidates-job.png` | `shots/admin-cand-2-candidates-job.png` ("1 applicant is not ranked yet", "Not ranked yet"), `shots/admin-cand2-4-ranked.png` (after matching: rank 1, 94%) |
| P2-11 | **partly fixed** | same file as P2-06 | 87af6fe | (no screenshot; text only, `harness/mid.js`) | `shots/mid2-1-leave-dialog.png`: reload asks (browser prompt), a sidebar link asks "Leave this page?"; `shots/mid2-2-back-restored.png`: Back to the form restores the text. **The Back button itself is not intercepted** (OBS-N1): text is saved, nobody is warned |
| P2-12 | fixed on Team, Jobs, Learning | `p2-12-mobile-tables-before.txt` | abd67c7 | `../phase2/shots/admin-360-_app_team.png` | `shots/admin-360-_app_team.png`, `shots/admin-360-_app_jobs.png`, `shots/seeker-360-_app_learning.png`, `shots/long2-1-detail.png`, `shots/long2-2-list.png`, `shots/firefox-admin-360-team.png`; no horizontal scroll on any walked page at 360 px, Chromium and Firefox |
| P2-13 | fixed | `p2-13-invitation-preview-before.txt`, `p2-13-signup-invite-before.txt` | 808d7f0 | `../phase2/shots/p-recruiter-1-link.png` | `shots/p-recruiter-1-link.png` (names the organization and role, address filled in, no workspace or role field), `shots/p208-1-signup.png` (a seeker is asked for no workspace name; it defaults to "<name>'s workspace") |
| P2-14 | fixed | `p2-14-invites-refresh-before.txt` | 2c74b50 | `../phase2/shots/wd-admin-1-demote-dialog.png` | `shots/wd-admin-1-demote-dialog.png`; after the demotion the pending list is gone without a reload (`out-wd.txt`, `out-wd2.txt`) |
| P2-15 | fixed (behaviour decided by the owner) | `p2-15-email-change-before.txt` (7 of 7 failed) | 3203442 | (no screenshot) | `shots/p215-1-profile.png`: read-only address, new address plus password, link goes to the new address. **Not verified:** that a real mail server delivers it (Mailpit only) |
| P2-16 | fixed | `p2-03-org-opens-before.txt` | 87af6fe | (no screenshot) | `shots/inv2-sam-4-accepted.png`: "You joined ... You are now working in it", header shows the organization and the hiring menu |
| P2-17 | fixed on every walked page | `p2-17-names-before.txt`, `p2-17-role-select-before.txt`, `p2-17-login-alert-before.txt` | bdc7c7b | (no screenshot; `../phase2/harness/walk-*.json` `unlabeled`) | route walks: `UNLABELED` and `NONAME` flags on 0 of 10 walks (`out-walk-*.txt`); one ArrowDown on a role no longer opens a dialog (`out-kbd2.txt`); `shots/p217b-1-login-error.png` (the error is in the page as an alert) |
| P2-18 | fixed | `p2-18-audit-words-before.txt` | bdc7c7b | `../phase2/walk-admin-1280.json` | `shots/rw-admin-2-audit.png`: sentences, no JSON, no raw role names (`out-rw-misc.txt`) |
| P2-19 | fixed (one-time cost, OBS-S1) | `p2-19-quiet-load-before.txt` | c59f940 | `../phase2/harness/walk-*.json` | anonymous `/`, `/login`, `/signup`: console and network empty (`out-rw-misc.txt`) |
| S-1 | confirmed real, fixed | `p2-09-s1-visible-actions-before.txt` | 2ad195f | - | `shots/rw-hiring_manager-2-candidates.png`: no "Move to stage" for a hiring manager (`out-rw-roles.txt`) |
| S-2 | confirmed real, fixed | `s2-s4-s5-before.txt` | bdc7c7b | - | `shots/s2-rae-1-after-demotion-save.png`: a demoted administrator's Save gives "You do not have permission to do that." and the page turns read-only without a reload |
| S-3 | answered in Batch A (ADR 0044); not re-walked | | | | |
| S-4 | confirmed (no `aria-busy`), fixed | `s2-s4-s5-before.txt` | bdc7c7b | - | `out-fail.txt`: while a request is in flight Publish is disabled and `aria-busy=true` |
| S-5 | candidate-search picker confirmed real, fixed; screening picker was already open-only | `s2-s4-s5-before.txt` | bdc7c7b | - | `shots/s5-_app_candidate-search.png`, `out-s5.txt`: no draft job in either picker |
| S-6 | unchanged, by design | | | | not re-tested |
| S-7 | not re-checked (stub extractor, not a model result) | | | | |

## New findings (not in Phase 2; not fixed)

| ID | What | Evidence |
|---|---|---|
| NEW-1 (relates to P2-03) | A person whose only real organization is the one they were invited to signs in on a browser that has not seen them before: the app opens their **personal workspace** (seeker menu, "<name>'s workspace"), not the organization. The remembered choice is kept per person in that browser (`localStorage`), so it does not follow them to another device. They find the organization by opening the switcher. Same cause for every walked hiring role: `walk.js` needed the switcher on each fresh login. | `out-p203.txt`, `shots/p203-newdevice-1-login-new-browser.png` |
| NEW-2 | A recruiter, hiring manager or interviewer who types `/app/resumes` gets a 403 (page error and console error); the menu does not offer it. Same in Phase 2 (`../phase2/harness/walk-recruiter-1280.json`): not new, now listed. | `out-walk-recruiter-1280.txt` |
| NEW-3 | At 360 px the floating Feedback button still sits on top of content (for example a role select on the Team page) while the page is scrolled; the page ends with room for it (P2-05) so no action is blocked. | `shots/admin-360-_app_team.png` |
| NEW-4 | The invitation sent to an already-registered address cannot be previewed by that person until they confirm their email (the Invitations page says so); not new, behaviour from Phase 1. | `out-invite2.txt` |

## What was not checked

- Safari and Edge. Firefox ran the routes, a Tab pass, P2-05 and the Team table (`out-firefox.txt`, `out-firefox2.txt`), not every scenario above.
- Screen readers. "Named controls" means the accessible name exists, not that it reads well.
- Real mail delivery, a real AI model, real data, a second machine, load.
- Every hiring page at every role was walked for routes, overflow, names and errors; the multi-step scenarios were run as the role that owns them (administrator, recruiter, hiring manager, seeker, interviewer), not once per role.
