import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../shared/components/Button';
import { AuthShell } from './AuthShell';
import { authApi } from './api';
import { takeTokenFromHash, releaseToken } from './linkToken';

// Opened from the link in the verification email: confirms the address on arrival and says what happened.
export function VerifyEmailPage() {
  const [token] = useState(takeTokenFromHash);
  const [status, setStatus] = useState(token ? 'working' : 'invalid'); // working | verified | invalid | error
  const headingRef = useRef(/** @type {any} */ (null));
  const started = useRef(false);

  useEffect(() => releaseToken(), []);

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true; // React strict mode runs effects twice; a link works once
    authApi
      .verifyEmail(token)
      .then(() => setStatus('verified'))
      .catch((err) => setStatus(err.code === 'INVALID_TOKEN' ? 'invalid' : 'error'));
  }, [token]);

  useEffect(() => {
    if (status !== 'working') /** @type {any} */ (headingRef.current)?.focus();
  }, [status]);

  const copy = {
    working: { title: 'Confirming your email…', body: 'One moment.' },
    verified: { title: 'Email confirmed', body: 'Thank you. Your email address is confirmed.' },
    invalid: {
      title: 'This link cannot be used',
      body: 'The link is invalid, has already been used, or has expired. Sign in and request a new one from Account & data.',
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
        <Button as={Link} to="/app/dashboard" className="w-full">
          Continue
        </Button>
      )}
    </AuthShell>
  );
}
