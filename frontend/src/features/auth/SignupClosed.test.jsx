import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SignupPage } from './SignupPage';
import { AuthProvider } from './AuthContext';
import { authApi } from './api';

vi.mock('./api', () => ({
  authApi: { refresh: vi.fn(), me: vi.fn(), signup: vi.fn(), demoAccounts: vi.fn() },
}));

function renderSignup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AuthProvider>
          <SignupPage />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('SignupPage when sign-ups are closed (VITE_SIGNUP_CLOSED=true)', () => {
  beforeEach(() => {
    /** @type {any} */ (authApi.refresh).mockRejectedValue(new Error('no session'));
    /** @type {any} */ (authApi.demoAccounts).mockRejectedValue(new Error('404'));
  });
  afterEach(() => vi.unstubAllEnvs());

  it('shows the form as usual when the flag is off', () => {
    renderSignup();
    expect(screen.getByRole('button', { name: /create account/i })).toBeInTheDocument();
  });

  it('replaces the form with a notice and a way to sign in, and creates nothing', () => {
    vi.stubEnv('VITE_SIGNUP_CLOSED', 'true');
    renderSignup();
    expect(screen.getByRole('heading', { name: /sign-ups are closed/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /create account/i })).toBeNull();
    expect(screen.getByRole('link', { name: /log in/i })).toHaveAttribute('href', '/login');
    expect(authApi.signup).not.toHaveBeenCalled();
  });
});
