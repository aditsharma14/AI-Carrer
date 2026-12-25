import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { loginSchema } from '../../shared/lib/schemas/auth.schema';
import { Input } from '../../shared/components/Input';
import { Button } from '../../shared/components/Button';
import { BusyNotice } from '../../shared/components/BusyNotice';
import { useState } from 'react';
import { SESSION_ENDED } from '../../shared/api/axiosClient';
import { useLogin } from './hooks';
import { messageToShow } from '../../shared/api/errorMessages';
import { DemoLoginButtons } from './DemoLoginButtons';

// Layout: a single centered card on the plain canvas background — no nav, no
// marketing chrome. Auth pages convert better when there's nothing else to
// look at, which is also why Linear/Vercel/Stripe all do the same thing.
export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const login = useLogin();
  // Sent here because the session ended while a page was open (not by signing out): say so, instead of a silent redirect.
  const [ended] = useState(() => sessionStorage.getItem(SESSION_ENDED) === 'expired');

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm(/** @type {any} */ ({ resolver: /** @type {any} */ (zodResolver(loginSchema)) }));

  async function onSubmit(/** @type {any} */ values) {
    try {
      await login.mutateAsync(values);
      sessionStorage.removeItem(SESSION_ENDED);
      navigate(location.state?.from?.pathname || '/app/dashboard', { replace: true });
    } catch {
      // The failure is already on screen (the default mutation error handler); what was typed stays in the form.
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <main className="w-full max-w-sm">
        <Link to="/" className="flex items-center justify-center gap-2 mb-8">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Sparkles size={17} />
          </div>
          <span className="text-base font-semibold text-slate-900">CareerCoach AI</span>
        </Link>

        <div className="rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">Welcome back</h1>
          <p className="text-sm text-slate-500 mt-1 mb-6">Log in to continue.</p>
          {ended && (
            <p
              role="status"
              className="mb-5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
            >
              Your session ended, so you were signed out. Sign in again to carry on. Text you had
              typed into a new job posting is kept on this device and comes back when you open the
              form.
            </p>
          )}

          {login.isError && (
            <p
              role="alert"
              className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
            >
              {messageToShow(login.error)}
            </p>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <Input
              label="Email"
              type="email"
              placeholder="you@company.com"
              error={errors.email?.message}
              {...register('email')}
            />
            <Input
              label="Password"
              type="password"
              placeholder="••••••••"
              error={errors.password?.message}
              {...register('password')}
            />
            <div className="text-right">
              <Link
                to="/forgot-password"
                className="text-sm font-medium text-indigo-600 hover:text-indigo-700"
              >
                Forgot your password?
              </Link>
            </div>
            <BusyNotice />
            <Button type="submit" className="w-full" loading={login.isPending}>
              Log in
            </Button>
          </form>
        </div>

        <DemoLoginButtons onSignedIn={() => navigate('/app/dashboard', { replace: true })} />

        <p className="text-center text-sm text-slate-500 mt-6">
          Don't have an account?{' '}
          <Link to="/signup" className="font-medium text-indigo-600 hover:text-indigo-700">
            Sign up
          </Link>
        </p>
      </main>
    </div>
  );
}
