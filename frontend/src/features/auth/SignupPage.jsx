import { useEffect, useState } from 'react';
import { useForm, useWatch, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { cn } from '../../shared/lib/cn';
import { signupSchema } from '../../shared/lib/schemas/auth.schema';
import { Input } from '../../shared/components/Input';
import { Button } from '../../shared/components/Button';
import { BusyNotice } from '../../shared/components/BusyNotice';
import { useSignup } from './hooks';
import { authApi } from './api';
import { takeTokenFromHash, releaseToken } from './linkToken';

const ROLE_OPTIONS = [
  { value: 'seeker', label: "I'm job seeking" },
  { value: 'org_admin', label: "I'm hiring" },
];

const ROLE_NAME = {
  org_admin: 'an Org admin',
  recruiter: 'a Recruiter',
  hiring_manager: 'a Hiring manager',
  interviewer: 'an Interviewer',
};

// A seeker is not asked to invent a name for their private workspace: left empty it is "<their name>'s workspace". A company must
// be named. The server still requires a name, so it is filled in before the form is checked.
const zod = zodResolver(signupSchema);
const withDefaultWorkspace = (
  /** @type {any} */ values,
  /** @type {any} */ ctx,
  /** @type {any} */ options
) =>
  zod(
    {
      ...values,
      organizationName:
        values.organizationName?.trim() ||
        (values.role === 'seeker' && values.name?.trim()
          ? `${values.name.trim()}'s workspace`
          : ''),
    },
    ctx,
    options
  );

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

  // What the link was sent for: the address and the organization, from the server (the link itself carries only a token).
  const invitation = useQuery({
    queryKey: ['invitation-preview', inviteToken],
    queryFn: () => authApi.invitationPreview(inviteToken),
    enabled: !!inviteToken,
    retry: false,
    staleTime: Infinity,
  });
  const linkIsDead = !!inviteToken && invitation.isError;

  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { errors },
  } = useForm(
    /** @type {any} */ ({
      resolver: /** @type {any} */ (withDefaultWorkspace),
      defaultValues: { role: 'seeker' },
    })
  );

  const role = useWatch({ control, name: 'role' });
  const invited = invitation.isSuccess ? invitation.data : null;
  useEffect(() => {
    if (invited) setValue('email', invited.email);
  }, [invited, setValue]);

  const [checkEmail, setCheckEmail] = useState(/** @type {string | null} */ (null));

  async function onSubmit(/** @type {any} */ values) {
    try {
      const user = await signup.mutateAsync(invited ? { ...values, inviteToken } : values);
      if (!user) setCheckEmail(values.email);
      else navigate('/app/dashboard', { replace: true });
    } catch {
      // The failure is already on screen (the default mutation error handler); what was typed stays in the form.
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
          {inviteToken && invitation.isPending && (
            <p role="status" className="mb-5 text-sm text-slate-500">
              Checking your invitation…
            </p>
          )}
          {invited && (
            <p
              role="status"
              className="mb-5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-800"
            >
              You were invited to join <strong>{invited.orgName}</strong> as{' '}
              {/** @type {any} */ (ROLE_NAME)[invited.role] || invited.role}. Create your account
              with the address below and you will be added to it.
            </p>
          )}
          {linkIsDead && (
            <p
              role="alert"
              className="mb-5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
            >
              This invitation link is no longer valid: it may have been used, withdrawn or expired.
              Ask the person who invited you to send a new one, or create an ordinary account below.
            </p>
          )}

          {!invited && (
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
          )}

          {checkEmail && (
            <div role="status" className="space-y-3 text-sm text-slate-700">
              <p className="font-medium text-slate-900">Check your email</p>
              <p>
                We sent a message to {checkEmail}. Open its link to confirm the address and choose
                your password; you cannot sign in before that. If you already have an account, the
                message says so.
              </p>
              <Link to="/login" className="text-indigo-600 hover:underline">
                Go to sign in
              </Link>
            </div>
          )}

          <form
            onSubmit={handleSubmit(onSubmit)}
            className="space-y-4"
            hidden={Boolean(checkEmail)}
          >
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
              readOnly={!!invited}
              error={/** @type {any} */ (errors).email?.message}
              {...register('email')}
            />
            {!invited && (
              <Input
                label={role === 'org_admin' ? 'Company name' : 'Workspace name (optional)'}
                placeholder={
                  role === 'org_admin' ? 'Acme Inc.' : 'Your name is used if you leave this empty'
                }
                error={/** @type {any} */ (errors).organizationName?.message}
                {...register('organizationName')}
              />
            )}
            <Input
              label="Password"
              type="password"
              placeholder="At least 8 characters"
              error={/** @type {any} */ (errors).password?.message}
              {...register('password')}
            />
            <BusyNotice />
            <Button
              type="submit"
              className="w-full"
              loading={signup.isPending}
              disabled={!!inviteToken && invitation.isPending}
            >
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
