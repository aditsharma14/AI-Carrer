# 0038. Withdrawn is a final status only the candidate sets, and it takes the application out of counts and rankings

Status: Accepted   ·   Date: 2026-12-23

## Context

A seeker could apply but never see the application again or take it back. The pipeline (`application.transitions.js`) is a recruiter's tool: every status in it is something a recruiter does to a candidate. "Withdrawn" is the opposite kind of fact: the candidate did it.

## Decision

1. **`withdrawn` is a status, but no transition leads to it.** It is not a target in `TRANSITIONS` and not in the recruiter's allowed targets (`RECRUITER_TARGETS`), so a recruiter's `PATCH` to `withdrawn` is a 400 and a move away from it is a 409 "is final". Only `POST /applications/:id/withdraw`, which acts on the caller's own application, sets it.
2. **What can be withdrawn:** `applied`, `screening`, `interviewing`, `offered` (withdrawing an offer is declining it). `hired` and `rejected` are decided; withdrawing them is a 409. Someone else's application is a 404.
3. **Withdrawing is one transaction:** the status and a history entry (`from`, `to`, who, when), `applicantCount` down by one (never below 0), the application's `MatchResult` deleted so it no longer ranks, and an outbox event `application.withdrawn` that notifies the recruiter who created the job (without the candidate's name). The audit log gets `application.withdrawn`.
4. **Withdrawn applications leave the recruiter's views:** the candidate list, search, candidate detail (404) and the analytics active-candidate count. They stay in the database with their history.
5. **Re-applying:** while the job is open, applying again after a withdrawal reopens the same application (`withdrawn` to `applied`, newest resume, `applicantCount` up by one, a new `application.created` event whose dedupe key includes the round). A live, hired or rejected application is still a 409; a closed job is a 404.
6. **The seeker sees** their own applications newest first, 20 a page, with status and history (without who made each change).

A matching run that was scoring while someone withdrew stores nothing for them: its write is one transaction that first writes the job's own document (which conflicts with the withdrawal's counter write, so the later one runs again and sees the other) and stores only the scores of applications that are still not withdrawn. The withdrawal's own deletion of the score stays as it was.

## Consequences

- Ranks of the remaining candidates have a gap until the next matching run; the ordering is unchanged. Noted in `docs/KNOWN_LIMITATIONS.md`.
- A candidate cannot use withdrawal to erase an application: the row and its history stay.
- A rejected candidate cannot re-apply (their rejection stands).

## Revisit when

Recruiters need to see who withdrew and why (a filter and an optional reason), or ranks must be contiguous at all times.

## Enforced by

- Commit subject: "applications: a seeker sees their own applications with status and history and can withdraw; withdrawn is final, set only by the candidate, and leaves the counts and rankings (ADR 0038)"
- Tests: `backend/test/integration/myApplications.test.js` (15 tests, real MongoDB and Redis), `backend/test/pipeline.test.js`, and `frontend/src/test/seeker.applications.integration.test.jsx` (3 tests).
