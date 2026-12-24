import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, anonymous, apiError, LISTEN } from './msw';
import { renderApp } from './harness';

// The sign-in side of the app through the real providers, router and axios client; only the HTTP answers are faked.
beforeAll(() => server.listen(LISTEN));
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
});
afterAll(() => server.close());

beforeEach(() => {
  window.location.hash = '';
});

describe('login', () => {
  it('signs in and lands on the dashboard', async () => {
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/login`, async ({ request }) => {
        const body = /** @type {any} */ (await request.json());
        expect(body).toEqual({ email: 'sam@example.test', password: 'a-long-password' });
        return HttpResponse.json({
          accessToken: 't',
          user: { id: 'u1', name: 'Sam Seeker', email: 'sam@example.test' },
        });
      }),
      http.get(`${API}/organizations/my-memberships`, () =>
        HttpResponse.json([{ orgId: 'o1', orgName: 'Acme', role: 'seeker' }])
      ),
      http.get(`${API}/demo/accounts`, () => apiError('Not found', 404, 'NOT_FOUND')),
      http.all(`${API}/*`, () => HttpResponse.json({ items: [], nextCursor: null }))
    );
    const user = userEvent.setup();
    renderApp('/login');
    await user.type(await screen.findByLabelText('Email'), 'sam@example.test');
    await user.type(screen.getByLabelText('Password'), 'a-long-password');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('heading', { name: /welcome back, sam/i })).toBeInTheDocument();
  });

  it('shows the server message when the password is wrong and stays on the page', async () => {
    server.use(
      ...anonymous(),
      http.get(`${API}/demo/accounts`, () => apiError('Not found', 404, 'NOT_FOUND')),
      http.post(`${API}/auth/login`, () =>
        apiError('Invalid email or password', 401, 'INVALID_CREDENTIALS')
      )
    );
    const user = userEvent.setup();
    renderApp('/login');
    await user.type(await screen.findByLabelText('Email'), 'sam@example.test');
    await user.type(screen.getByLabelText('Password'), 'wrong-password-1');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Invalid email or password')).toBeInTheDocument();
    // also announced to a screen reader, in the page and not only in a toast (P2-17)
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
  });

  it('checks the form before sending anything', async () => {
    server.use(
      ...anonymous(),
      http.get(`${API}/demo/accounts`, () => apiError('Not found', 404, 'NOT_FOUND'))
    );
    const user = userEvent.setup();
    renderApp('/login');
    await user.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findAllByText(/required|valid|enter/i)).not.toHaveLength(0);
  });

  it('offers the demo accounts when the server has the demo on, and signs in with one click', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    server.use(
      ...anonymous(),
      http.get(`${API}/demo/accounts`, () =>
        HttpResponse.json({
          accounts: [{ key: 'seeker', label: 'Demo job seeker', description: 'Sample data' }],
        })
      ),
      http.post(`${API}/demo/login`, () =>
        HttpResponse.json({
          accessToken: 't',
          user: { id: 'u1', name: 'Demo Seeker', email: 'd@example.test' },
        })
      ),
      http.get(`${API}/organizations/my-memberships`, () =>
        HttpResponse.json([{ orgId: 'o1', orgName: 'Demo', role: 'seeker' }])
      ),
      http.all(`${API}/*`, () => HttpResponse.json({ items: [], nextCursor: null }))
    );
    const user = userEvent.setup();
    renderApp('/login');
    await user.click(await screen.findByRole('button', { name: /demo job seeker/i }));
    expect(await screen.findByRole('heading', { name: /welcome back, demo/i })).toBeInTheDocument();
  });

  it('says so when the demo cannot be opened', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    server.use(
      ...anonymous(),
      http.get(`${API}/demo/accounts`, () =>
        HttpResponse.json({
          accounts: [{ key: 'seeker', label: 'Demo job seeker', description: 'Sample data' }],
        })
      ),
      http.post(`${API}/demo/login`, () => apiError('Demo is resetting', 503, 'UNAVAILABLE'))
    );
    const user = userEvent.setup();
    renderApp('/login');
    await user.click(await screen.findByRole('button', { name: /demo job seeker/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/demo is resetting/i);
  });
});

describe('route guard', () => {
  it('sends a visitor without a session from the app to the login page', async () => {
    server.use(
      ...anonymous(),
      http.get(`${API}/demo/accounts`, () => apiError('Not found', 404, 'NOT_FOUND'))
    );
    renderApp('/app/dashboard');
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
  });

  it('keeps a seeker out of the recruiter pages', async () => {
    server.use(
      ...signedIn('seeker'),
      http.all(`${API}/*`, () => HttpResponse.json({ items: [], nextCursor: null }))
    );
    renderApp('/app/jobs');
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: /job postings/i })).not.toBeInTheDocument()
    );
    expect(await screen.findByRole('heading', { name: /welcome back, sam/i })).toBeInTheDocument();
  });

  it('sends an unknown address to the landing page', async () => {
    server.use(...anonymous());
    renderApp('/no/such/page');
    expect(
      await screen.findByRole('heading', { level: 1, name: /one ai for your career/i })
    ).toBeInTheDocument();
  });
});

describe('signup', () => {
  it('creates a seeker account and lands on the dashboard', async () => {
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/signup`, async ({ request }) => {
        const body = /** @type {any} */ (await request.json());
        expect(body.role).toBe('seeker');
        return HttpResponse.json({
          accessToken: 't',
          user: { id: 'u1', name: 'New Person', email: 'new@example.test' },
        });
      }),
      http.get(`${API}/organizations/my-memberships`, () =>
        HttpResponse.json([{ orgId: 'o1', orgName: 'Mine', role: 'seeker' }])
      ),
      http.all(`${API}/*`, () => HttpResponse.json({ items: [], nextCursor: null }))
    );
    const user = userEvent.setup();
    renderApp('/signup');
    await user.type(await screen.findByLabelText('Full name'), 'New Person');
    await user.type(screen.getByLabelText('Email'), 'new@example.test');
    await user.type(screen.getByLabelText('Workspace name (optional)'), 'Mine');
    await user.type(screen.getByLabelText('Password'), 'a-long-password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('heading', { name: /welcome back, new/i })).toBeInTheDocument();
  });

  it('asks for a company name when hiring, and shows a refusal from the server', async () => {
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/signup`, () =>
        apiError('Email already registered', 409, 'EMAIL_TAKEN')
      )
    );
    const user = userEvent.setup();
    renderApp('/signup');
    await user.click(await screen.findByRole('button', { name: "I'm hiring" }));
    await user.type(screen.getByLabelText('Full name'), 'Rae Recruiter');
    await user.type(screen.getByLabelText('Email'), 'rae@example.test');
    await user.type(screen.getByLabelText('Company name'), 'Acme');
    await user.type(screen.getByLabelText('Password'), 'a-long-password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Email already registered')).toBeInTheDocument();
  });
});

describe('password reset and email links', () => {
  it('forgot password says the same thing whatever the server knows', async () => {
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/forgot-password`, () => HttpResponse.json({ ok: true }))
    );
    const user = userEvent.setup();
    renderApp('/forgot-password');
    await user.type(await screen.findByLabelText('Email'), 'sam@example.test');
    await user.click(screen.getByRole('button', { name: /send/i }));
    expect(await screen.findByText(/if an account exists/i)).toBeInTheDocument();
  });

  it('forgot password reports a server problem as a problem', async () => {
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/forgot-password`, () => apiError('boom', 500, 'INTERNAL'))
    );
    const user = userEvent.setup();
    renderApp('/forgot-password');
    await user.type(await screen.findByLabelText('Email'), 'sam@example.test');
    await user.click(screen.getByRole('button', { name: /send/i }));
    expect(await screen.findByText(/could not send that just now/i)).toBeInTheDocument();
  });

  it('reset password with a good link changes the password', async () => {
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/reset-password`, async ({ request }) => {
        expect(/** @type {any} */ (await request.json())).toEqual({
          token: 'abc-link-token',
          password: 'a-new-long-password',
        });
        return HttpResponse.json({ ok: true });
      })
    );
    window.location.hash = '#token=abc-link-token';
    const user = userEvent.setup();
    renderApp('/reset-password');
    await user.type(await screen.findByLabelText('New password'), 'a-new-long-password');
    await user.type(screen.getByLabelText('Confirm new password'), 'a-new-long-password');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByRole('link', { name: /log in/i })).toBeInTheDocument();
  });

  it('reset password with a used link says it cannot be used', async () => {
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/reset-password`, () => apiError('bad', 400, 'INVALID_TOKEN'))
    );
    window.location.hash = '#token=used-link-token';
    const user = userEvent.setup();
    renderApp('/reset-password');
    await user.type(await screen.findByLabelText('New password'), 'a-new-long-password');
    await user.type(screen.getByLabelText('Confirm new password'), 'a-new-long-password');
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    expect(await screen.findByRole('heading', { name: /cannot be used/i })).toBeInTheDocument();
  });

  it('reset password without a token says the link cannot be used', async () => {
    server.use(...anonymous());
    renderApp('/reset-password');
    expect(await screen.findByRole('heading', { name: /cannot be used/i })).toBeInTheDocument();
  });

  it('verify email confirms a good link', async () => {
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/verify-email`, () => HttpResponse.json({ ok: true }))
    );
    window.location.hash = '#token=good-link-token';
    renderApp('/verify-email');
    expect(await screen.findByRole('heading', { name: /email confirmed/i })).toBeInTheDocument();
  });

  it('the link sent to a new address changes the email and sends the person to sign in again', async () => {
    let body = /** @type {any} */ (null);
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/confirm-email-change`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ message: 'changed' });
      })
    );
    window.location.hash = '#token=change-link-token';
    renderApp('/confirm-email-change');
    expect(
      await screen.findByRole('heading', { name: /email address changed/i })
    ).toBeInTheDocument();
    expect(body).toEqual({ token: 'change-link-token' });
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
  });

  it('a used or expired change link says so', async () => {
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/confirm-email-change`, () => apiError('used', 400, 'INVALID_TOKEN'))
    );
    window.location.hash = '#token=used-change-token';
    renderApp('/confirm-email-change');
    expect(await screen.findByRole('heading', { name: /cannot be used/i })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/ask for the change again/i);
  });

  it('verify email reports a link that was already used', async () => {
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/verify-email`, () => apiError('used', 400, 'INVALID_TOKEN'))
    );
    window.location.hash = '#token=used-link-token';
    renderApp('/verify-email');
    expect(await screen.findByRole('heading', { name: /cannot be used/i })).toBeInTheDocument();
  });

  it('verify email reports a server problem differently from a bad link', async () => {
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/verify-email`, () => apiError('boom', 500, 'INTERNAL'))
    );
    window.location.hash = '#token=whatever-link-token';
    renderApp('/verify-email');
    expect(await screen.findByRole('heading', { name: /could not confirm/i })).toBeInTheDocument();
  });
});
