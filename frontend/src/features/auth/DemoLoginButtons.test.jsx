import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DemoLoginButtons } from './DemoLoginButtons';
import { AuthProvider } from './AuthContext';
import { authApi } from './api';

vi.mock('./api', () => ({
  authApi: { refresh: vi.fn(), me: vi.fn(), demoAccounts: vi.fn(), demoLogin: vi.fn() },
}));

const ACCOUNTS = [
  {
    key: 'recruiter',
    label: 'Try as a recruiter',
    role: 'org_admin',
    description: 'Open jobs and a hiring pipeline.',
  },
  {
    key: 'seeker',
    label: 'Try as a job seeker',
    role: 'seeker',
    description: 'Resumes, matches and the coach.',
  },
];

function renderButtons(onSignedIn = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AuthProvider>
          <DemoLoginButtons onSignedIn={onSignedIn} />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return onSignedIn;
}

describe('DemoLoginButtons', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('does not ask the server for demo accounts unless the build is the demo', async () => {
    vi.stubEnv('VITE_DEMO_MODE', '');
    vi.stubEnv('VITE_SIGNUP_CLOSED', '');
    renderButtons();
    await new Promise((r) => setTimeout(r, 30));
    expect(authApi.demoAccounts).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    /** @type {any} */ (authApi.refresh).mockRejectedValue(new Error('no session'));
    /** @type {any} */ (authApi.demoAccounts).mockReset();
    /** @type {any} */ (authApi.demoLogin).mockReset();
  });

  it('shows nothing when the server is not in demo mode (the route answers 404)', async () => {
    /** @type {any} */ (authApi.demoAccounts).mockRejectedValue(
      Object.assign(new Error('Route not found'), { status: 404 })
    );
    renderButtons();
    await waitFor(() => expect(authApi.demoAccounts).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /try as/i })).toBeNull();
    expect(screen.queryByText(/demo/i)).toBeNull();
  });

  it('shows one button per demo account, with what it opens', async () => {
    /** @type {any} */ (authApi.demoAccounts).mockResolvedValue({ accounts: ACCOUNTS });
    renderButtons();
    expect(await screen.findByRole('button', { name: /try as a recruiter/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try as a job seeker/i })).toBeInTheDocument();
    expect(screen.getByText(/open jobs and a hiring pipeline/i)).toBeInTheDocument();
  });

  it('signs in with one click, with no password, and hands over to the page', async () => {
    /** @type {any} */ (authApi.demoAccounts).mockResolvedValue({ accounts: ACCOUNTS });
    /** @type {any} */ (authApi.demoLogin).mockResolvedValue({
      accessToken: 'tok',
      user: { id: 'u1', name: 'Sam Seeker', email: 'seeker@demo.invalid' },
    });
    const onSignedIn = renderButtons();
    await userEvent.click(await screen.findByRole('button', { name: /try as a job seeker/i }));
    await waitFor(() => expect(authApi.demoLogin).toHaveBeenCalledWith('seeker'));
    await waitFor(() => expect(onSignedIn).toHaveBeenCalledTimes(1));
  });

  it('says so, and stays usable, when the sign-in fails', async () => {
    /** @type {any} */ (authApi.demoAccounts).mockResolvedValue({ accounts: ACCOUNTS });
    /** @type {any} */ (authApi.demoLogin).mockRejectedValue(
      new Error('The demo has not been seeded yet.')
    );
    const onSignedIn = renderButtons();
    await userEvent.click(await screen.findByRole('button', { name: /try as a recruiter/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/not been seeded/i);
    expect(onSignedIn).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /try as a recruiter/i })).toBeEnabled();
  });
});
