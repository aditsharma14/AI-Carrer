# 0047. With real email connected, sign-up answers a known address like a new one and mails its owner

Status: Accepted   ·   Date: 2026-12-26

## Context

CAR-4. Sign-up answered a known address with 409 and a new one with 201 and a session, so anyone could ask the form whether a person has an account (the code said so: "closing that fully needs an email verification step"; that step now exists).

## Decision

When `EMAIL_PROVIDER=smtp` (real email connected) and the sign-up has no invitation link:
- a **new** address creates the account (user, organization, membership, no session) and mails the confirmation link; the answer is **202 `{ status: "check_your_email" }`**, no cookie;
- a **known** address creates nothing and answers the **same 202, same body, no cookie**; its owner is mailed "You already have an account" with the sign-in and reset links, **at most once an hour per address** (Redis key, so the form cannot be used to fill an inbox; Redis down: the mail is sent);
- the person signs in with the password they chose after confirming (unconfirmed accounts could always sign in; nothing about that changed). The screen says "Check your email".

With email off (`log` or `dev`: there is nobody to mail) the answer is today's: 201 with a session, or 409. A sign-up with an invitation link keeps its session: the link already proves the mailbox, and only the invited person holds it.

**Timing** (test/integration/signupKnownAddress.test.js, real SMTP to Mailpit, 9 pairs): median 430 ms for a new address and 402 ms for a known one, a difference of 27 ms (6%); the password hash is done in both. The test fails if the difference passes 20%.

## Consequences

- With real email, sign-up no longer logs the person in at once: one more step for every new person. This is the price of not answering the question.
- A known address still shows in two places: the owner's mailbox (intended), and the time to answer (6% apart, measured; not zero).
- A person who mistypes their own address waits for a mail that never comes; the screen says what to expect.

## Enforced by

test/integration/signupKnownAddress.test.js; test/integration/auth.test.js (email off: 409 stays); frontend SignupPage.test.jsx.
