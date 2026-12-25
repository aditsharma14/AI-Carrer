import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from 'react-router-dom';
import { resetPasswordSchema } from '../../shared/lib/schemas/auth.schema';
import { Input } from '../../shared/components/Input';
import { Button } from '../../shared/components/Button';
import { BusyNotice } from '../../shared/components/BusyNotice';
import { AuthShell } from './AuthShell';
import { authApi } from './api';
import { takeTokenFromHash, releaseToken } from './linkToken';

export function ResetPasswordPage() {
  // Read once, on the first render, and kept in state: the address bar no longer holds it afterwards.
  const [token] = useState(takeTokenFromHash);
  useEffect(() => releaseToken(), []);
  const [status, setStatus] = useState('form'); // form | done | invalid
  const [problem, setProblem] = useState('');
  const headingRef = useRef(/** @type {any} */ (null));
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm(
    /** @type {any} */ ({ resolver: /** @type {any} */ (zodResolver(resetPasswordSchema)) })
  );

  async function onSubmit(/** @type {any} */ { password }) {
    setProblem('');
    try {
      await authApi.resetPassword({ token, password });
      setStatus('done');
    } catch (err) {
      if (/** @type {any} */ (err).code === 'INVALID_TOKEN') setStatus('invalid');
      else
        setProblem(
          /** @type {any} */ (err).status === 400
            ? 'That password is not allowed. Use 8 to 72 bytes.'
            : 'We could not change the password just now. Please try again.'
        );
    }
  }

  // Move focus to the heading when the page changes state, so a screen reader announces it and a keyboard user is not left on a vanished button.
  useEffect(() => {
    if (status !== 'form') /** @type {any} */ (headingRef.current)?.focus();
  }, [status]);

  if (!token || status === 'invalid') {
    return (
      <AuthShell
        title="This link cannot be used"
        headingRef={headingRef}
        footer={
          <Link to="/login" className="font-medium text-indigo-600 hover:text-indigo-700">
            Back to log in
          </Link>
        }
      >
        <p role="alert" className="mb-4 text-sm text-slate-600">
          The link is invalid, has already been used, or has expired. Reset links work once and last
          30 minutes.
        </p>
        <Button as={Link} to="/forgot-password" className="w-full">
          Request a new link
        </Button>
      </AuthShell>
    );
  }

  if (status === 'done') {
    return (
      <AuthShell title="Password changed" headingRef={headingRef}>
        <p role="status" className="mb-4 text-sm text-slate-600">
          Your password has been changed and every device has been signed out. Log in with the new
          password.
        </p>
        <Button as={Link} to="/login" className="w-full">
          Go to log in
        </Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Choose a new password"
      subtitle="Using this link signs you out everywhere."
      headingRef={headingRef}
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <Input
          label="New password"
          type="password"
          autoComplete="new-password"
          error={errors.password?.message}
          {...register('password')}
        />
        <Input
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          error={errors.confirmPassword?.message}
          {...register('confirmPassword')}
        />
        {problem && (
          <p role="alert" className="text-sm text-rose-600">
            {problem}
          </p>
        )}
        <BusyNotice />
        <Button type="submit" className="w-full" loading={isSubmitting}>
          Change password
        </Button>
      </form>
    </AuthShell>
  );
}
