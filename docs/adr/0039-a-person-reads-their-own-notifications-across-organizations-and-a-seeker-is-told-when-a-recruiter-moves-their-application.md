# 0039. A person reads their own notifications across organizations, and a seeker is told when a recruiter moves their application

Status: Accepted   ·   Date: 2026-12-23

## Context

Notifications were written (a recruiter is told about an application) but nothing could read them: the bell in the top bar was a placeholder. A seeker was told nothing when a recruiter moved their application.

## Decision

1. **Four routes, all the caller's own:** `GET /notifications` (newest first, a cursor, 20 a page), `GET /notifications/unread-count`, `POST /notifications/:id/read` and `POST /notifications/read-all`. None takes a user id; every query holds the caller's id from the access token. Someone else's notification is a 404; marking a read one again is a 204.
2. **The reads are cross-tenant on purpose.** A notification is stored under the organization that caused it, and a person who belongs to several reads one list. The repository says `allowCrossTenant` and filters by the caller's user id in every function (the same narrow exception as the candidate's own applications, ADR 0038), with a test that another person's notification is never listed or marked.
3. **A status change tells the candidate.** Moving an application writes an outbox event `application.status_changed` in the same transaction as the status and its history, so a move that is rolled back leaves no event and a committed move always has one. The relay turns it into a notification in the candidate's own organization: "Your application to <job title> is now <Status>." It names no recruiter. The dedupe key holds the number of moves, so each move is told once and a repeated delivery changes nothing.
4. **The bell** polls the unread count once a minute and loads the list only when it is opened. Opening a notification marks it read and goes to its page.

## Consequences

- Moving an application now costs one more write (the event) in the same transaction.
- Notifications are not pushed: a seeker sees one at the next poll or page load, up to a minute later.
- Invitations are not announced here; they have their own page (ADR 0037).
- Notifications have no age limit yet (open question for the owner in `docs/DATA_LIFECYCLE.md`).

## Revisit when

A push channel (server-sent events) is wanted, or the number of notifications per person makes an age limit necessary.

## Enforced by

- Commit subject: "notifications: the bell lists a person's own notifications, shows the unread count and marks them read; a seeker is told when a recruiter moves their application (ADR 0039)"
- Tests: `backend/test/integration/notifications.test.js` (9 tests, real MongoDB and Redis), `backend/test/pipeline.test.js`, and `frontend/src/test/notifications.integration.test.jsx` (4 tests).
