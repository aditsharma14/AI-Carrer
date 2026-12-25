import { describe, it, expect, vi, beforeAll, afterEach, afterAll } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, apiError, anonymous, LISTEN, USERS } from './msw';
import { renderApp } from './harness';

// Which organization the app opens in (P2-03, P2-16, P2-06). Fake API, real providers.
beforeAll(() => server.listen(LISTEN));
afterEach(() => {
  server.resetHandlers();
  window.history.replaceState(null, '', '/');
});
afterAll(() => server.close());

const TWO = [
  { orgId: '111111111111111111111111', orgName: 'Sam Space', role: 'seeker' },
  { orgId: 'aaaaaaaaaaaaaaaaaaaaaaaa', orgName: 'Acme Hiring', role: 'recruiter' },
];
/** @param {any[]} memberships @param {any} [user] */
const session = (memberships, user = USERS.seeker) => [
  http.post(`${API}/auth/refresh`, () => HttpResponse.json({ accessToken: 'test-token' })),
  http.get(`${API}/auth/me`, () => HttpResponse.json(user)),
  http.get(`${API}/organizations/my-memberships`, () => HttpResponse.json(memberships)),
  http.get(`${API}/invites`, () => HttpResponse.json({ items: [] })),
  http.get(`${API}/notifications/unread-count`, () => HttpResponse.json({ count: 0 })),
];

describe('the organization the app opens in', () => {
  it('after accepting an invitation, works in the organization just joined and says so', async () => {
    let joined = false;
    server.use(
      http.get(`${API}/organizations/my-memberships`, () =>
        HttpResponse.json(joined ? TWO : TWO.slice(0, 1))
      ),
      ...session(TWO.slice(0, 1)).slice(0, 2),
      http.get(`${API}/invites`, () =>
        HttpResponse.json({
          items: joined
            ? []
            : [{ id: 'm9', orgName: 'Acme Hiring', role: 'recruiter', expiresAt: '2027-01-01' }],
        })
      ),
      http.post(`${API}/invites/m9/accept`, () => {
        joined = true;
        return HttpResponse.json({ orgId: 'aaaaaaaaaaaaaaaaaaaaaaaa', role: 'recruiter' });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/invitations');
    await user.click(
      await screen.findByRole('button', { name: 'Accept invitation from Acme Hiring' })
    );
    expect(
      await screen.findByText(/you joined acme hiring.*now working in it/i)
    ).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Acme Hiring' })).toBeVisible();
  });

  it('on a browser that has never seen the person, opens the organization the server remembers', async () => {
    server.use(...session(TWO, { ...USERS.seeker, lastOrgId: 'aaaaaaaaaaaaaaaaaaaaaaaa' }));
    const view = renderApp('/app/dashboard');
    expect(await screen.findByRole('button', { name: 'Acme Hiring' })).toBeVisible();
    view.unmount();
  });

  it('tells the server which organization was chosen, so the next device opens it', async () => {
    const hex = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const orgs = TWO;
    let sent = /** @type {any} */ (null);
    server.use(
      ...session(orgs),
      http.patch(`${API}/users/me`, async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ...USERS.seeker, lastOrgId: hex });
      })
    );
    const user = userEvent.setup();
    const view = renderApp('/app/dashboard');
    await user.click(await screen.findByRole('button', { name: 'Sam Space' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Acme Hiring' }));
    await vi.waitFor(() => expect(sent).toEqual({ lastOrgId: hex }));
    view.unmount();
  });

  it('opens the organization used last time, for that person only', async () => {
    server.use(...session(TWO));
    const user = userEvent.setup();
    renderApp('/app/invitations');
    await user.click(await screen.findByRole('button', { name: 'Sam Space' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Acme Hiring' }));
    expect(await screen.findByRole('button', { name: 'Acme Hiring' })).toBeVisible();
    document.body.innerHTML = '';

    // the same person comes back
    renderApp('/app/invitations', { keepStorage: true });
    expect(await screen.findByRole('button', { name: 'Acme Hiring' })).toBeVisible();
  });

  it('does not hand one person the last choice of the person before them', async () => {
    server.use(...session(TWO));
    const user = userEvent.setup();
    const first = renderApp('/app/invitations');
    await user.click(await screen.findByRole('button', { name: 'Sam Space' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Acme Hiring' }));
    await screen.findByRole('button', { name: 'Acme Hiring' });
    first.unmount();

    server.use(...session(TWO, { ...USERS.recruiter, id: 'u7' }));
    renderApp('/app/invitations', { keepStorage: true });
    expect(await screen.findByRole('button', { name: 'Sam Space' })).toBeVisible();
  });

  it('when removed from the organization it was working in, says so and moves to the first one left', async () => {
    let removed = false;
    const both = TWO.map((m) => ({ ...m, role: 'recruiter' }));
    server.use(
      ...session(both, USERS.recruiter),
      http.get(`${API}/organizations/my-memberships`, () =>
        HttpResponse.json(removed ? both.slice(0, 1) : both)
      ),
      http.get(`${API}/jobs`, ({ request }) => {
        if (request.headers.get('x-org-id') !== 'aaaaaaaaaaaaaaaaaaaaaaaa')
          return HttpResponse.json({ items: [] });
        removed = true;
        return apiError('User is not a member of the requested organization', 403, 'FORBIDDEN');
      })
    );
    const user = userEvent.setup();
    renderApp('/app/jobs');
    await user.click(await screen.findByRole('button', { name: 'Sam Space' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Acme Hiring' }));
    expect(await screen.findByText(/no longer a member of Acme Hiring/i)).toBeInTheDocument();
    expect(await screen.findByText('Sam Space')).toBeVisible();
    expect(screen.queryByText(/couldn't load your jobs/i)).not.toBeInTheDocument();
  });

  it('after signing up from an invitation link, opens the organization they were invited to and says so', async () => {
    const TOKEN = `${'a'.repeat(24)}.${'B'.repeat(43)}`;
    let signedUp = false;
    server.use(
      http.get(`${API}/organizations/my-memberships`, () => HttpResponse.json(TWO)),
      http.post(`${API}/auth/refresh`, () =>
        signedUp
          ? HttpResponse.json({ accessToken: 'test-token' })
          : HttpResponse.json({ code: 'UNAUTHENTICATED', message: 'No session' }, { status: 401 })
      ),
      http.post(`${API}/auth/invitation`, () =>
        HttpResponse.json({
          email: 'new-hire@example.test',
          orgName: 'Acme Hiring',
          role: 'recruiter',
        })
      ),
      http.post(`${API}/auth/signup`, () => {
        signedUp = true;
        return HttpResponse.json(
          {
            accessToken: 'tok',
            user: { ...USERS.seeker, id: 'u9' },
            joinedOrgId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
          },
          { status: 201 }
        );
      }),
      http.get(`${API}/auth/me`, () => HttpResponse.json({ ...USERS.seeker, id: 'u9' })),
      http.get(`${API}/notifications/unread-count`, () => HttpResponse.json({ count: 0 })),
      http.get(`${API}/resumes/latest-ats-score`, () => HttpResponse.json(null)),
      ...anonymous()
    );
    window.history.replaceState(null, '', `/signup#invite=${encodeURIComponent(TOKEN)}`);
    const user = userEvent.setup();
    renderApp('/signup');
    await user.type(await screen.findByLabelText('Full name'), 'New Hire');
    await user.type(screen.getByLabelText('Password'), 'a-long-enough-password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(
      await screen.findByText(/you joined acme hiring.*now working in it/i)
    ).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Acme Hiring' })).toBeVisible();
  });

  it('removed while the new-job form is open: Publish explains it once and what was typed is kept', async () => {
    const both = TWO.map((m) => ({ ...m, role: 'recruiter' }));
    let removed = false;
    server.use(
      http.get(`${API}/organizations/my-memberships`, () =>
        HttpResponse.json(removed ? both.slice(0, 1) : both)
      ),
      ...session(both, USERS.recruiter),
      http.post(`${API}/jobs`, () => {
        removed = true;
        return apiError('User is not a member of the requested organization', 403, 'FORBIDDEN');
      })
    );
    const user = userEvent.setup();
    renderApp('/app/jobs/new');
    await user.click(await screen.findByRole('button', { name: 'Sam Space' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Acme Hiring' }));
    await user.type(await screen.findByLabelText('Job title'), 'Data Engineer');
    await user.type(screen.getByLabelText('Description'), 'Build pipelines and keep them running.');
    await user.click(screen.getByRole('button', { name: /save as draft/i }));
    expect(await screen.findByText(/no longer a member of Acme Hiring/i)).toBeInTheDocument();
    expect(screen.queryByText(/permission/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Job title')).toHaveValue('Data Engineer');
  });
});
