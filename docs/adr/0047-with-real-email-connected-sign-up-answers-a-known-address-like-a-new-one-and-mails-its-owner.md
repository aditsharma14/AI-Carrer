# 0047. With real email connected, sign-up answers a known address like a new one and mails its owner

Status: Accepted   ·   Date: 2026-12-26

## Context

CAR-4. Sign-up answered a known address with 409 and a new one with 201 and a session, so anyone could ask the form whether a person has an account (the code said so: "closing that fully needs an email verification step"; that step now exists).

## Decision

When `EMAIL_PROVIDER=smtp` (real email connected) and the sign-up has no invitation link:
- a **new** address creates the account (user, organization, membership, no session) and mails a link; the answer is **202 `{ status: "check_your_email" }`**, no cookie;
- a **known** address creates nothing and answers the **same 202, same body, no cookie**; its owner is mailed "You already have an account" with the sign-in and reset links, **at most once an hour per address** (Redis key, so the form cannot be used to fill an inbox; Redis down: the mail is sent);
- **two sign-ups for one new address at the same moment** both answer 202: the second one's duplicate-key error is the same as "known address" (before: 409 in 4 of 8 tries, which showed the address had an account).

With email off (`log` or `dev`: there is nobody to mail) the answer is today's: 201 with a session, or 409. A sign-up with an invitation link keeps its session: the link already proves the mailbox, and only the invited person holds it.

### Sign-in (correction, 2026-12-26)

The first version of this ADR said "unconfirmed accounts could always sign in; nothing about that changed". That left the question open one step later: sign up with an address and password P, then sign in with P: **401** if the address already had an account, **200** if it did not. Stage B was checked on 9f345c6 and that was found. Now:

1. **No session before the mailbox is proven.** With real email connected, `POST /auth/login` for an account whose email is not confirmed answers like a wrong password: the same 401, code `UNAUTHORIZED`, message and no cookie. The password is compared first (the same bcrypt work), so the **time** is the same, and because the answer is a 401 the sign-in guard and the route limiter **count it like a wrong password**: the 429 arrives at the same attempt for an unconfirmed account with the right password, a known account with a wrong one and an unknown address (test: 6 in all three cases). A separate "not verified" answer would be the same leak, so there is none.
2. **One message for both cases**: "Wrong details, or the address is not confirmed yet. If you have not confirmed it, choose "Forgot your password?" for a link that confirms it." The resend is the existing forgot-password route, which already answers every address the same way (same status, body and time floor, the hourly limit applied silently).
3. **A stranger's password never opens the account.** Anyone can sign up with someone else's address and choose the password. So the mail a new account gets is a **password-choice link** (the single-use reset link, valid 24 hours instead of 30 minutes): opening it proves the mailbox AND makes the owner choose the password, which replaces the one typed into the form (setPasswordAndConfirmMailbox, ends every session and link). The plain confirmation link (`/verify-email`) refuses that token. If the owner never opens it, the stranger still cannot sign in, because the account is unconfirmed.
4. **Existing unconfirmed accounts** (made before email was switched on, never confirmed): they cannot sign in until their owner uses "Forgot your password?", which confirms the address and sets a password. This is the cost of switching on, and it is the same step for every such person. **Confirmed accounts, invited people (their link confirmed the address at sign-up) and demo accounts (created confirmed) are not affected.**
5. **Public routes that take an address**: sign-up, sign-in and forgot-password (the others take a link: reset, verify, change of address, invitation preview, or a fixed demo account name). For each, a known, an unknown and an unconfirmed address are answered alike: test/integration/unconfirmedSignIn.test.js, last test.

**Timing** (real SMTP to Mailpit): sign-up, median 430 ms for a new address and 402 ms for a known one, 27 ms apart (6%); sign-in, the correct password on an unconfirmed account and a wrong one on the same account are within the 20% the test allows (it prints both medians). The password hash is done in all of them.

## Consequences

- With real email, sign-up does not log the person in, and they choose their password **from the mail**: one more step for every new person, and the password typed into the sign-up form is only checked for strength. This is the price of not answering the question, and of a stranger not being able to choose someone's password.
- The sign-in message is vaguer than before when email is connected ("wrong details, or not confirmed"): a person who has not confirmed is told what to do, a person who mistyped is not misled.
- A known address still shows in two places: the owner's mailbox (intended), and the time to answer (6% apart, measured; not zero).
- A person who mistypes their own address waits for a mail that never comes; the screen says what to expect. The link expires in 24 hours; after that "Forgot your password?" gives a new one.

## Enforced by

test/integration/unconfirmedSignIn.test.js (same answer, same time, same count, the takeover, existing and invited accounts, every public route), test/integration/signupKnownAddress.test.js (including the two at once); test/integration/auth.test.js (email off: 409 stays); frontend SignupPage.test.jsx; e2e/tests (every journey signs up, opens the mailed link, chooses the password and signs in).
