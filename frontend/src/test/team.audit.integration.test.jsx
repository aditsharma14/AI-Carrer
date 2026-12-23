import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { server, http, HttpResponse, API, signedIn, apiError, LISTEN } from './msw';
import { renderApp } from './harness';

// Removing a member asks first and shows why the last administrator cannot go; the administrator reads the audit log (ADR 0040).
beforeAll(() => server.listen(LISTEN));
afterEach(() => {
  server.resetHandlers();
  toast.remove(); // toasts are global: one test's must not be on screen in the next
});
afterAll(() => server.close());

const MEMBERS = [
  {
    membershipId: 'm1',
    id: 'u1',
    name: 'Ada Admin',
    email: 'ada@example.test',
    role: 'org_admin',
    status: 'active',
  },
  {
    membershipId: 'm2',
    id: 'u2',
    name: 'Rae Recruiter',
    email: 'rae@example.test',
    role: 'recruiter',
    status: 'active',
  },
];

describe('removing a member', () => {
  it('asks first, names the person, and removes nobody when the answer is no', async () => {
    const deleted = /** @type {string[]} */ ([]);
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/organizations/members`, () => HttpResponse.json(MEMBERS)),
      http.get(`${API}/organizations/invites`, () => HttpResponse.json({ items: [] })),
      http.delete(`${API}/organizations/members/:id`, ({ params }) => {
        deleted.push(String(params.id));
        return new HttpResponse(null, { status: 204 });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/team');
    await user.click(await screen.findByRole('button', { name: 'Remove Rae Recruiter' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Rae Recruiter/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Keep member' }));
    expect(deleted).toEqual([]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Remove Rae Recruiter' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove member' })
    );
    await waitFor(() => expect(deleted).toEqual(['m2']));
  });

  it('says why when the last administrator cannot be removed', async () => {
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/organizations/members`, () => HttpResponse.json(MEMBERS)),
      http.get(`${API}/organizations/invites`, () => HttpResponse.json({ items: [] })),
      http.delete(`${API}/organizations/members/m1`, () =>
        apiError(
          'This is the only active administrator. Make someone else an administrator first.',
          409,
          'LAST_ADMIN'
        )
      )
    );
    const user = userEvent.setup();
    renderApp('/app/team');
    await user.click(await screen.findByRole('button', { name: 'Remove Ada Admin' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove member' })
    );
    expect(await screen.findByText(/only active administrator/i)).toBeInTheDocument();
    expect(screen.queryByText('Member removed')).toBeNull();
  });
});

describe('the audit log', () => {
  const ENTRIES = [
    {
      id: 'e2',
      at: '2026-12-22T10:00:00Z',
      actorUserId: 'u1',
      actorName: 'Ada Admin',
      action: 'member.removed',
      targetType: 'Membership',
      targetId: 'm2',
      metadata: null,
    },
    {
      id: 'e1',
      at: '2026-12-21T09:00:00Z',
      actorUserId: 'u1',
      actorName: 'Ada Admin',
      action: 'job.status_changed',
      targetType: 'Job',
      targetId: 'j1',
      metadata: { from: 'draft', to: 'open' },
    },
  ];

  it('lists what happened, newest first, and filters by action', async () => {
    const asked = /** @type {string[]} */ ([]);
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/audit-log`, ({ request }) => {
        const action = new URL(request.url).searchParams.get('action');
        asked.push(action ?? '');
        return HttpResponse.json({
          items: action ? ENTRIES.filter((e) => e.action === action) : ENTRIES,
          nextCursor: null,
        });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/audit-log');
    expect(await screen.findByRole('heading', { name: 'Audit log' })).toBeInTheDocument();
    expect(await screen.findByText('member.removed')).toBeInTheDocument();
    expect(screen.getByText('job.status_changed')).toBeInTheDocument();
    expect(screen.getAllByText('Ada Admin')).toHaveLength(2);

    await user.type(screen.getByLabelText('Filter by action'), 'member.removed');
    await user.click(screen.getByRole('button', { name: 'Apply filter' }));
    await waitFor(() => expect(asked).toContain('member.removed'));
    await waitFor(() => expect(screen.queryByText('job.status_changed')).toBeNull());
  });

  it('is in the menu for an administrator and not for a recruiter, who is sent away from the page', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/audit-log`, () => HttpResponse.json({ items: ENTRIES, nextCursor: null })),
      http.get(`${API}/organizations/members`, () => HttpResponse.json(MEMBERS))
    );
    renderApp('/app/audit-log');
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Audit log' })).toBeNull());
    expect(screen.queryByRole('link', { name: 'Audit log' })).toBeNull();
  });

  it('shows the link in the menu to an administrator', async () => {
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/organizations/members`, () => HttpResponse.json(MEMBERS)),
      http.get(`${API}/organizations/invites`, () => HttpResponse.json({ items: [] }))
    );
    renderApp('/app/team');
    expect((await screen.findAllByRole('link', { name: 'Audit log' })).length).toBeGreaterThan(0);
  });
});
