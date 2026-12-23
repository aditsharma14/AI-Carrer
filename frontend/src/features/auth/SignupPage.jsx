import { useEffect, useState } from 'react';
import { useForm, useWatch, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import { cn } from '../../shared/lib/cn';
import { signupSchema } from '../../shared/lib/schemas/auth.schema';
import { Input } from '../../shared/components/Input';
import { Button } from '../../shared/components/Button';
import { useSignup } from './hooks';
import { takeTokenFromHash, releaseToken } from './linkToken';

const ROLE_OPTIONS = [
  { value: 'seeker', label: "I'm job seeking" },
  { value: 'org_admin', label: "I'm hiring" },
];

// VITE_SIGNUP_CLOSED=true (build time) swaps the form for a notice: used by the public demo and by an invite-only launch. The server
// enforces it too (the demo guard answers 403 DEMO_MODE on POST /auth/signup), so hiding the form is a courtesy, not the control.
export function SignupPage() {
  if (import.meta.env.VITE_SIGNUP_CLOSED === 'true') return <SignupClosed />;
  return <SignupForm />;
}

function SignupClosed() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <main className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-7 text-center shadow-sm">
        <h1 className="text-lg font-semibold text-slate-900">Sign-ups are closed</h1>
        <p className="mt-2 text-sm text-slate-500">
          New accounts are by invitation for now. You can still try the product with sample data.
        </p>
        <Link
          to="/login"
          className="mt-5 inline-block text-sm font-medium text-indigo-600 hover:text-indigo-700"
        >
          Log in or try the demo
        </Link>
      </main>
    </div>
  );
}

function SignupForm() {
  const navigate = useNavigate();
  const signup = useSignup();
  // The link in an invitation email carries a single-use token after the # (ADR 0037). Read once and removed from the address bar.
  const [inviteToken] = useState(() => takeTokenFromHash('invite'));
  useEffect(() => releaseToken('invite'), []);

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm(
    /** @type {any} */ ({
      resolver: /** @type {any} */ (zodResolver(signupSchema)),
      defaultValues: { role: 'seeker' },
    })
  );

  const role = useWatch({ control, name: 'role' });

  async function onSubmit(/** @type {any} */ values) {
    try {
      await signup.mutateAsync(inviteToken ? { ...values, inviteToken } : values);
      navigate('/app/dashboard', { replace: true });
    } catch (err) {
      toast.error(/** @type {any} */ (err).message || 'Could not create your account');
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <main className="w-full max-w-sm">
        <Link to="/" className="flex items-center justify-center gap-2 mb-8">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Sparkles size={17} />
          </div>
          <span className="text-base font-semibold text-slate-900">CareerCoach AI</span>
        </Link>

        <div className="rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">Create your account</h1>
          <p className="text-sm text-slate-500 mt-1 mb-6">Start free — no credit card required.</p>
          {inviteToken && (
            <p
              role="status"
              className="mb-5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-800"
            >
              You were invited to join an organization. Sign up with the email address the
              invitation was sent to, and you will be added to it.
            </p>
          )}

          <Controller
            name="role"
            control={control}
            render={({ field }) => (
              <div className="grid grid-cols-2 gap-2 mb-5">
                {ROLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => field.onChange(opt.value)}
                    className={cn(
                      'rounded-lg border px-3 py-2 text-sm font-medium transition-colors',
                      field.value === opt.value
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                        : 'border-slate-300 text-slate-600 hover:bg-slate-50'
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          />

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <Input
              label="Full name"
              placeholder="Jane Doe"
              error={/** @type {any} */ (errors).name?.message}
              {...register('name')}
            />
            <Input
              label="Email"
              type="email"
              placeholder="you@company.com"
              error={/** @type {any} */ (errors).email?.message}
              {...register('email')}
            />
            <Input
              label={role === 'org_admin' ? 'Company name' : 'A name for your workspace'}
              placeholder={role === 'org_admin' ? 'Acme Inc.' : 'My Career Workspace'}
              error={/** @type {any} */ (errors).organizationName?.message}
              {...register('organizationName')}
            />
            <Input
              label="Password"
              type="password"
              placeholder="At least 8 characters"
              error={/** @type {any} */ (errors).password?.message}
              {...register('password')}
            />
            <Button type="submit" className="w-full" loading={signup.isPending}>
              Create account
            </Button>
          </form>
        </div>

        <p className="text-center text-sm text-slate-500 mt-6">
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-indigo-600 hover:text-indigo-700">
            Log in
          </Link>
        </p>
      </main>
    </div>
  );
}
