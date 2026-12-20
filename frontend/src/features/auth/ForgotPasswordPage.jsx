import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from 'react-router-dom';
import { forgotPasswordSchema } from '../../shared/lib/schemas/auth.schema';
import { Input } from '../../shared/components/Input';
import { Button } from '../../shared/components/Button';
import { AuthShell } from './AuthShell';
import { authApi } from './api';

// Asks for an email address and says the same thing whatever the server answers (AUTH-02): the page must not
// reveal whether the address has an account, so a success and a "no such account" look alike, and so does a
// failure to send. Only a network or server problem is reported as a problem.
export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState('');
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm(
    /** @type {any} */ ({ resolver: /** @type {any} */ (zodResolver(forgotPasswordSchema)) })
  );

  async function onSubmit(/** @type {any} */ { email }) {
    setProblem('');
    try {
      await authApi.forgotPassword(email);
      setSent(true);
    } catch (err) {
      // 400 means the address is not shaped like one; anything else is a server or network problem.
      setProblem(
        /** @type {any} */ (err).status === 400
          ? 'Enter a valid email address.'
          : 'We could not send that just now. Please try again in a moment.'
      );
    }
  }

  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter your account email and we will send you a link to choose a new password."
      footer={
        <Link to="/login" className="font-medium text-indigo-600 hover:text-indigo-700">
          Back to log in
        </Link>
      }
    >
      {sent ? (
        <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
          If an account exists for that email, a reset link is on its way. The link works once and
          expires in 30 minutes.
        </p>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          <Input
            label="Email"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            error={errors.email?.message}
            {...register('email')}
          />
          {problem && (
            <p role="alert" className="text-sm text-rose-600">
              {problem}
            </p>
          )}
          <Button type="submit" className="w-full" loading={isSubmitting}>
            Send reset link
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
