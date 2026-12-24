import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FlaskConical } from 'lucide-react';
import { authApi } from './api';
import { useDemoLogin } from './hooks';

// One-click sign-in for the public demo. The server answers 404 on /demo/accounts unless it runs with DEMO_MODE=true, so on a normal
// deployment this renders nothing at all. No password is typed or stored: the server opens a session for the named seeded account.
// The demo build says so (VITE_DEMO_MODE, or VITE_SIGNUP_CLOSED, which every demo build already sets): other deployments do not ask the
// server for accounts it will answer 404 to, so their browser console stays quiet (P2-19).
const demoUi = () =>
  import.meta.env.VITE_DEMO_MODE === 'true' || import.meta.env.VITE_SIGNUP_CLOSED === 'true';

/**
 * @param {{ onSignedIn: () => void | Promise<void> }} props
 */
export function DemoLoginButtons(/** @type {any} */ { onSignedIn }) {
  const accounts = useQuery({
    queryKey: ['demo', 'accounts'],
    queryFn: authApi.demoAccounts,
    enabled: demoUi(),
    retry: false,
    staleTime: Infinity,
  });
  const demoLogin = useDemoLogin();
  const [failure, setFailure] = useState('');
  const [pending, setPending] = useState('');

  const list = accounts.data?.accounts;
  if (!list || list.length === 0) return null;

  /** @param {string} key */
  async function signInAs(key) {
    setFailure('');
    setPending(key);
    try {
      await demoLogin.mutateAsync(/** @type {any} */ (key));
      onSignedIn();
    } catch (err) {
      setFailure(
        (err instanceof Error && err.message) || 'Could not open the demo. Try again in a moment.'
      );
    } finally {
      setPending('');
    }
  }

  return (
    <section
      aria-labelledby="demo-heading"
      className="mt-6 rounded-2xl border border-indigo-200 bg-indigo-50 p-5"
    >
      <h2
        id="demo-heading"
        className="flex items-center gap-2 text-sm font-semibold text-indigo-900"
      >
        <FlaskConical size={16} aria-hidden="true" /> Public demo: no sign-up needed
      </h2>
      <p className="mt-1 text-xs text-indigo-800">
        Sample data only. Everything is reset every night; some actions are switched off.
      </p>
      <div className="mt-3 space-y-2">
        {list.map((/** @type {{key: string; [x: string]: any}} */ account) => (
          <button
            key={account.key}
            type="button"
            disabled={pending !== ''}
            onClick={() => signInAs(account.key)}
            className="w-full rounded-lg border border-indigo-300 bg-white px-4 py-3 text-left transition hover:border-indigo-500 hover:bg-indigo-50 disabled:cursor-wait disabled:opacity-60"
          >
            <span className="block text-sm font-semibold text-slate-900">{account.label}</span>
            <span className="block text-xs text-slate-600">{account.description}</span>
          </button>
        ))}
      </div>
      {failure && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {failure}
        </p>
      )}
    </section>
  );
}
