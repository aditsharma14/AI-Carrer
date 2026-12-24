import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../shared/components/Button';
import { AuthShell } from './AuthShell';
import { authApi } from './api';
import { takeTokenFromHash, releaseToken } from './linkToken';

// Opened from the link in the verification email (kind "verify") or the link sent to a NEW address (kind "change"): confirms on arrival and
// says what happened.
export function VerifyEmailPage({ kind = 'verify' }) {
  const change = kind === 'change';
  const [token] = useState(takeTokenFromHash);
  const [status, setStatus] = useState(token ? 'working' : 'invalid'); // working | verified | invalid | error
  const headingRef = useRef(/** @type {any} */ (null));
  const started = useRef(false);

  useEffect(() => releaseToken(), []);

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true; // React strict mode runs effects twice; a link works once
    (change ? authApi.confirmEmailChange(token) : authApi.verifyEmail(token))
      .then(() => setStatus('verified'))
      .catch((err) => setStatus(err.code === 'INVALID_TOKEN' ? 'invalid' : 'error'));
  }, [token, change]);

  useEffect(() => {
    if (status !== 'working') /** @type {any} */ (headingRef.current)?.focus();
  }, [status]);

  const copy = {
    working: {
      title: change ? 'Changing your email…' : 'Confirming your email…',
      body: 'One moment.',
    },
    verified: change
      ? {
          title: 'Email address changed',
          body: 'Your sign-in email is now the new address. For your safety every device was signed out: sign in again with it.',
        }
      : { title: 'Email confirmed', body: 'Thank you. Your email address is confirmed.' },
    invalid: {
      title: 'This link cannot be used',
      body: change
        ? 'The link is invalid, has already been used, or has expired. Sign in and ask for the change again from Profile Settings.'
        : 'The link is invalid, has already been used, or has expired. Sign in and request a new one from Account & data.',
    },
    error: {
      title: 'We could not confirm your email',
      body: 'Something went wrong on our side. Please open the link again in a moment.',
    },
  }[status];

  return (
    <AuthShell title={/** @type {any} */ (copy).title} headingRef={headingRef}>
      <p
        role={status === 'invalid' || status === 'error' ? 'alert' : 'status'}
        className="mb-4 text-sm text-slate-600"
      >
        {/** @type {any} */ (copy).body}
      </p>
      {status !== 'working' && (
        <Button
          as={Link}
          to={change && status === 'verified' ? '/login' : '/app/dashboard'}
          className="w-full"
        >
          {change && status === 'verified' ? 'Sign in' : 'Continue'}
        </Button>
      )}
    </AuthShell>
  );
}
