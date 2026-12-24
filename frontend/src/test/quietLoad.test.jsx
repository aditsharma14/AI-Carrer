import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, LISTEN, USERS } from './msw';
import { renderApp } from './harness';

// P2-19: a first-time visitor's browser console stays quiet: no refresh call that can only answer 401, and no call for the demo sign-ins
// on a deployment that is not the demo.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

/** Records which of the two calls were made. */
const watch = () => {
  const calls = { refresh: 0, demoAccounts: 0 };
  return {
    calls,
    handlers: [
      http.post(`${API}/auth/refresh`, () => {
        calls.refresh += 1;
        return HttpResponse.json(
          { code: 'UNAUTHENTICATED', message: 'No session' },
          { status: 401 }
        );
      }),
      http.get(`${API}/demo/accounts`, () => {
        calls.demoAccounts += 1;
        return HttpResponse.json({ code: 'NOT_FOUND', message: 'Not found' }, { status: 404 });
      }),
    ],
  };
};

describe('a visitor who has never signed in on this browser', () => {
  it('opening the login page makes neither call', async () => {
    const { calls, handlers } = watch();
    server.use(...handlers);
    renderApp('/login', { hint: false });
    expect(await screen.findByRole('button', { name: /log in/i })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toEqual({ refresh: 0, demoAccounts: 0 });
  });

  it('is sent to the login page from a private page, again without a call', async () => {
    const { calls, handlers } = watch();
    server.use(...handlers);
    renderApp('/app/dashboard', { hint: false });
    expect(await screen.findByRole('button', { name: /log in/i })).toBeInTheDocument();
    expect(calls.refresh).toBe(0);
  });
});

describe('a browser that has signed in before', () => {
  it('asks the server whether the session is still there', async () => {
    const { calls, handlers } = watch();
    server.use(...handlers);
    renderApp('/login', { hint: true });
    await screen.findByRole('button', { name: /log in/i });
    await waitFor(() => expect(calls.refresh).toBe(1));
  });

  it('remembers after signing in, and forgets after signing out', async () => {
    server.use(
      http.post(`${API}/auth/refresh`, () =>
        HttpResponse.json({ code: 'UNAUTHENTICATED', message: 'No session' }, { status: 401 })
      ),
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json({ accessToken: 'tok', user: USERS.recruiter })
      ),
      http.post(`${API}/auth/logout`, () => new HttpResponse(null, { status: 204 })),
      ...signedIn('recruiter').slice(1),
      http.get(`${API}/notifications/unread-count`, () => HttpResponse.json({ count: 0 })),
      http.get(`${API}/analytics/overview`, () => HttpResponse.json({})),
      http.get(`${API}/jobs`, () => HttpResponse.json({ items: [] }))
    );
    const user = userEvent.setup();
    renderApp('/login', { hint: false });
    await user.type(await screen.findByLabelText('Email'), 'rae@example.test');
    await user.type(screen.getByLabelText('Password'), 'a-long-enough-password');
    await user.click(screen.getByRole('button', { name: /log in/i }));
    await waitFor(() => expect(localStorage.getItem('sessionHint')).toBe('1'));
    await user.click(await screen.findByRole('button', { name: 'Account menu' }));
    await user.click(await screen.findByRole('menuitem', { name: /log out/i }));
    await waitFor(() => expect(localStorage.getItem('sessionHint')).toBeNull());
  });
});
