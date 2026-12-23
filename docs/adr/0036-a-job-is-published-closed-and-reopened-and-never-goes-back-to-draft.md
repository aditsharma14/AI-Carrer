# 0036. A job is published, closed and reopened, and never goes back to draft; closing keeps the applications

Status: Accepted   ·   Date: 2026-12-23

## Context

The job form always saved a draft, the screens had no way to change a job's status, and seekers see only `open` jobs, so no job posted from the web app could be applied to (TD-46). The API already accepted a status on create and update, with no rules about which moves were allowed and no record of who made them.

## Decision

1. **The lifecycle is data** (`job.transitions.js`): `draft → open` (publish), `open → closed` (close), `closed → open` (reopen). Nothing goes back to `draft`, because applications may already point at the job and a draft is invisible to seekers. Asking for the status a job already has is accepted and changes nothing.
2. **Closing stops new applications and keeps everything else.** A closed job is not offered to seekers and `POST /jobs/:id/apply` answers 404 for it. Applications already made stay, `applicantCount` does not change, and the recruiter can still move them through the pipeline, because a candidate who applied last week is owed an answer. Closing does not reject, withdraw or notify anyone. The screen says this in the confirmation before it closes.
3. **A status change is a compare-and-set** on the status that was read (`updateJob` takes `expectedStatus`). If another request changed it first and the result is what this request wanted, it succeeds as a no-op; otherwise the answer is 409 "changed by someone else".
4. **Each change of status is audited** as `job.status_changed` with `from` and `to`. Edits that do not change the status are covered by the generic request audit.
5. **The form is one page for create and edit.** A new job is saved as a draft or published at once; an edit never sends the status. Optional fields (the location) can be cleared by sending an empty string; the title and the description cannot be empty.

## Consequences

- A recruiter can run the whole life of a job from the UI, and a seeker can find and apply to what was published.
- Nobody can hide a job that already has applicants by sending it back to draft; closing is the way to stop new ones.
- Reopening a job makes it visible again to everyone, including seekers who already applied (they get a 409 "already applied" if they try again).

## Revisit when

A recruiter needs to unpublish a job with no applicants (a draft that was published by mistake): that would be `open → draft` allowed only while `applicantCount` is 0.

## Enforced by

- Commit subject: "jobs: a job can be saved as a draft or published, edited, closed and reopened from the UI; the lifecycle is data, a status change is audited and compare-and-set (TD-46, part 1)"
- Tests: `backend/test/integration/jobPublishing.test.js` (10 tests, real MongoDB and Redis) and `frontend/src/test/recruiter.jobPublishing.test.jsx` (6 tests).
