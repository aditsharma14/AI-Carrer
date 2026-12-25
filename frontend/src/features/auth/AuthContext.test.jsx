import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { AuthProvider } from './AuthContext';
import { RequireAuth } from '../../app/guards/RequireAuth';
import { authApi } from './api';
import { hasSessionHint, setSessionHint, clearSessionHint, clearAccessToken } from './tokenStore';

vi.mock('./api', () => ({ authApi: { refresh: vi.fn(), me: vi.fn() } }));

// What a reload, or a new tab, does when the server cannot be asked or answers "not now". Only a 401 means "no session": anything else says
// nothing about the session, so the person is not shown the sign-in page and the browser keeps remembering that they were signed in.
const failure = (/** @type {number | undefined} */ status) =>
  Object.assign(new Error('failed'), { status, code: status ? 'X' : 'NETWORK_ERROR' });

function open() {
  render(
    <MemoryRouter initialEntries={['/app']}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<p>Sign in page</p>} />
          <Route element={<RequireAuth />}>
            <Route path="/app" element={<p>Your workspace</p>} />
          </Route>
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );
}

describe('start-up refresh', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearAccessToken();
    setSessionHint();
  });

  it('a 401 means there is no session: the sign-in page, and the browser forgets it was signed in', async () => {
    /** @type {any} */ (authApi.refresh).mockRejectedValue(failure(401));
    open();
    expect(await screen.findByText('Sign in page')).toBeInTheDocument();
    expect(hasSessionHint()).toBe(false);
  });

  it.each([
    ['429 too many requests', 429],
    ['503 busy', 503],
    ['500 server error', 500],
    ['no answer (offline)', undefined],
  ])(
    '%s: says it is reconnecting, offers a retry, keeps the hint, and does not show the sign-in page',
    async (_name, status) => {
      /** @type {any} */ (authApi.refresh).mockRejectedValue(failure(status));
      open();
      expect(await screen.findByText(/reconnecting/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
      expect(screen.queryByText('Sign in page')).toBeNull();
      expect(hasSessionHint()).toBe(true);
    }
  );

  it('after the failure, Try again signs the person back in and shows the page they asked for', async () => {
    /** @type {any} */ (authApi.refresh)
      .mockRejectedValueOnce(failure(503))
      .mockResolvedValue({ accessToken: 'fresh' });
    /** @type {any} */ (authApi.me).mockResolvedValue({
      id: 'u1',
      name: 'Ada',
      email: 'ada@example.test',
    });
    open();
    await userEvent.click(await screen.findByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Your workspace')).toBeInTheDocument();
    expect(authApi.refresh).toHaveBeenCalledTimes(2);
    expect(hasSessionHint()).toBe(true);
  });

  it('a retry that is answered 401 ends it: the sign-in page', async () => {
    /** @type {any} */ (authApi.refresh)
      .mockRejectedValueOnce(failure(429))
      .mockRejectedValue(failure(401));
    open();
    await userEvent.click(await screen.findByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Sign in page')).toBeInTheDocument();
    await waitFor(() => expect(hasSessionHint()).toBe(false));
  });

  it('the profile call failing after a good refresh is treated the same way: reconnecting, not signed out', async () => {
    /** @type {any} */ (authApi.refresh).mockResolvedValue({ accessToken: 'fresh' });
    /** @type {any} */ (authApi.me).mockRejectedValue(failure(503));
    open();
    expect(await screen.findByText(/reconnecting/i)).toBeInTheDocument();
    expect(hasSessionHint()).toBe(true);
    clearSessionHint();
  });
});
