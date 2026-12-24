import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, anonymous, apiError, LISTEN } from './msw';
import { renderApp } from './harness';

// Invitations in the real app (ADR 0037): an administrator sees and cancels pending invitations; the invited person sees, accepts or
// declines their own; a person with no account signs up from the link in the email.
beforeAll(() => server.listen(LISTEN));
afterEach(() => {
  server.resetHandlers();
  window.history.replaceState(null, '', '/');
});
afterAll(() => server.close());

const PENDING = [
  {
    id: 'i1',
    email: 'pat@example.test',
    role: 'interviewer',
    invitedAt: '2026-12-20T10:00:00Z',
    expiresAt: '2026-12-27T10:00:00Z',
  },
  {
    id: 'i2',
    email: 'new-hire@example.test',
    role: 'recruiter',
    invitedAt: '2026-12-21T10:00:00Z',
    expiresAt: '2026-12-28T10:00:00Z',
  },
];
const MEMBERS = [
  {
    membershipId: 'm1',
    id: 'u2',
    name: 'Rae Recruiter',
    email: 'rae@example.test',
    role: 'org_admin',
    status: 'active',
  },
];

describe('the team page: pending invitations', () => {
  it('lists them by address and role, and cancels one after a confirmation', async () => {
    let cancelled = '';
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/organizations/members`, () => HttpResponse.json(MEMBERS)),
      http.get(`${API}/organizations/invites`, () =>
        HttpResponse.json({
          items: cancelled ? PENDING.filter((p) => p.id !== cancelled) : PENDING,
        })
      ),
      http.delete(`${API}/organizations/invites/i1`, () => {
        cancelled = 'i1';
        return new HttpResponse(null, { status: 204 });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/team');
    expect(await screen.findByText('pat@example.test')).toBeInTheDocument();
    expect(screen.getByText('new-hire@example.test')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cancel invitation to pat@example.test' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/pat@example.test/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Keep invitation' }));
    expect(cancelled).toBe('');

    await user.click(screen.getByRole('button', { name: 'Cancel invitation to pat@example.test' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel invitation' })
    );
    await waitFor(() => expect(cancelled).toBe('i1'));
    await waitFor(() => expect(screen.queryByText('pat@example.test')).not.toBeInTheDocument());
    expect(screen.getByText('new-hire@example.test')).toBeInTheDocument();
  });

  it('does not ask a recruiter (who cannot manage invitations) for the list', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/organizations/members`, () => HttpResponse.json(MEMBERS))
    );
    renderApp('/app/team');
    expect(await screen.findByText('Rae Recruiter')).toBeInTheDocument();
    expect(screen.queryByText(/pending invitations/i)).not.toBeInTheDocument();
  });
});

describe('my invitations', () => {
  const MINE = {
    id: 'm9',
    orgName: 'Acme Hiring',
    role: 'recruiter',
    invitedBy: 'Ada Admin',
    invitedAt: '2026-12-21T10:00:00Z',
    expiresAt: '2026-12-28T10:00:00Z',
  };
  const memberships = (/** @type {boolean} */ joined) => [
    { orgId: 'o1', orgName: 'Sam Space', role: 'seeker' },
    ...(joined ? [{ orgId: 'o2', orgName: 'Acme Hiring', role: 'recruiter' }] : []),
  ];

  it('lists my invitations and accepting one makes me a member of that organization', async () => {
    let joined = false;
    server.use(
      http.get(`${API}/organizations/my-memberships`, () => HttpResponse.json(memberships(joined))),
      ...signedIn('seeker'),
      http.get(`${API}/invites`, () => HttpResponse.json({ items: joined ? [] : [MINE] })),
      http.post(`${API}/invites/m9/accept`, () => {
        joined = true;
        return HttpResponse.json({ orgId: 'o2', role: 'recruiter' });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/invitations');
    expect(await screen.findByText('Acme Hiring')).toBeInTheDocument();
    expect(screen.getByText(/Ada Admin/)).toBeInTheDocument();
    expect(screen.getByText(/recruiter/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Accept invitation from Acme Hiring' }));
    expect(await screen.findByText(/you joined acme hiring/i)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Accept invitation/ })).not.toBeInTheDocument()
    );
    expect(await screen.findByText(/no invitations/i)).toBeInTheDocument();
  });

  it('tells a person whose address is not verified that invitations appear once it is', async () => {
    server.use(
      http.get(`${API}/auth/me`, () =>
        HttpResponse.json({
          id: 'u1',
          name: 'Sam',
          email: 'sam@example.test',
          emailVerified: false,
        })
      ),
      ...signedIn('seeker'),
      http.get(`${API}/invites`, () => HttpResponse.json({ items: [] }))
    );
    renderApp('/app/invitations');
    expect(await screen.findByText(/confirm your email/i)).toBeInTheDocument();
  });

  it('declining asks first and then removes the invitation', async () => {
    let declined = false;
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/invites`, () => HttpResponse.json({ items: declined ? [] : [MINE] })),
      http.post(`${API}/invites/m9/decline`, () => {
        declined = true;
        return new HttpResponse(null, { status: 204 });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/invitations');
    await user.click(
      await screen.findByRole('button', { name: 'Decline invitation from Acme Hiring' })
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Keep invitation' }));
    expect(declined).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Decline invitation from Acme Hiring' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Decline invitation' })
    );
    await waitFor(() => expect(declined).toBe(true));
    expect(await screen.findByText(/no invitations/i)).toBeInTheDocument();
  });

  it('says so when an invitation is no longer there', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/invites`, () => HttpResponse.json({ items: [MINE] })),
      http.post(`${API}/invites/m9/accept`, () =>
        apiError('Invitation not found', 404, 'NOT_FOUND')
      )
    );
    const user = userEvent.setup();
    renderApp('/app/invitations');
    await user.click(
      await screen.findByRole('button', { name: 'Accept invitation from Acme Hiring' })
    );
    expect(await screen.findByText(/no longer available|not found/i)).toBeInTheDocument();
  });

  it('has a link in the navigation', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/invites`, () => HttpResponse.json({ items: [] }))
    );
    renderApp('/app/invitations');
    expect((await screen.findAllByRole('link', { name: 'Invitations' }))[0]).toHaveAttribute(
      'href',
      '/app/invitations'
    );
  });
});

describe('signing up from an invitation link', () => {
  const TOKEN = `${'a'.repeat(24)}.${'B'.repeat(43)}`;

  it('sends the token from the link, takes it out of the address bar, and tells the person they were invited', async () => {
    let body = /** @type {any} */ (null);
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/invitation`, () =>
        HttpResponse.json({
          email: 'new-hire@example.test',
          orgName: 'Acme Hiring',
          role: 'recruiter',
        })
      ),
      http.post(`${API}/auth/signup`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(
          {
            accessToken: 'tok',
            user: { id: 'u9', name: 'New', email: 'new-hire@example.test', emailVerified: true },
          },
          { status: 201 }
        );
      }),
      ...signedIn('seeker'),
      http.get(`${API}/invites`, () => HttpResponse.json({ items: [] }))
    );
    window.history.replaceState(null, '', `/signup#invite=${encodeURIComponent(TOKEN)}`);
    const user = userEvent.setup();
    renderApp('/signup');
    expect(await screen.findByText(/you were invited to join/i)).toBeInTheDocument();
    expect(window.location.hash).toBe('');
    await user.type(screen.getByLabelText('Full name'), 'New Hire');
    await user.type(screen.getByLabelText('Password'), 'a-long-enough-password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(body).not.toBeNull());
    expect(body.inviteToken).toBe(TOKEN);
  });

  it('without a link the form is the ordinary one and sends no token', async () => {
    let body = /** @type {any} */ (null);
    server.use(
      ...anonymous(),
      http.post(`${API}/auth/signup`, async ({ request }) => {
        body = await request.json();
        return apiError('We could not create an account with these details.', 409, 'CONFLICT');
      })
    );
    const user = userEvent.setup();
    renderApp('/signup');
    expect(screen.queryByText(/you were invited/i)).not.toBeInTheDocument();
    await user.type(await screen.findByLabelText('Full name'), 'New Hire');
    await user.type(screen.getByLabelText('Email'), 'new-hire@example.test');
    await user.type(screen.getByLabelText('Workspace name (optional)'), 'My space');
    await user.type(screen.getByLabelText('Password'), 'a-long-enough-password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(body).not.toBeNull());
    expect(body.inviteToken).toBeUndefined();
  });
});
