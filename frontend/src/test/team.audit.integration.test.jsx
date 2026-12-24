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
    expect(await screen.findByText('Removed a member')).toBeInTheDocument();
    expect(screen.getByText('Changed a job from draft to open')).toBeInTheDocument();
    // no raw action names, no JSON (P2-18)
    expect(screen.queryByText(/member\.removed|job\.status_changed|[{]/)).toBeNull();
    expect(screen.getAllByText('Ada Admin')).toHaveLength(2);

    await user.type(screen.getByLabelText('Filter by action'), 'member.removed');
    await user.click(screen.getByRole('button', { name: 'Apply filter' }));
    await waitFor(() => expect(asked).toContain('member.removed'));
    await waitFor(() => expect(screen.queryByText('Changed a job from draft to open')).toBeNull());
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

describe('changing a role (ADR 0041)', () => {
  const team = (/** @type {any[]} */ extra = []) => [
    http.get(`${API}/organizations/members`, () => HttpResponse.json(MEMBERS)),
    http.get(`${API}/organizations/invites`, () => HttpResponse.json({ items: [] })),
    ...extra,
  ];

  it('an administrator picks another role for a member and the change is sent for that member', async () => {
    const patched = /** @type {any[]} */ ([]);
    server.use(
      ...signedIn('org_admin'),
      ...team([
        http.patch(`${API}/organizations/members/:id`, async ({ params, request }) => {
          patched.push([params.id, await request.json()]);
          return HttpResponse.json({ ...MEMBERS[1], role: 'hiring_manager' });
        }),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/team');
    const select = await screen.findByRole('combobox', { name: 'Role of Rae Recruiter' });
    expect(select).toHaveValue('recruiter');
    await user.selectOptions(select, 'hiring_manager');
    await user.click(screen.getByRole('button', { name: /^Change role of/ }));
    expect(patched).toEqual([]); // choosing is not saving: the change is confirmed first (ADR 0041)
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Change role' })
    );
    await waitFor(() =>
      expect(patched).toEqual([['m2', { role: 'hiring_manager', expectedRole: 'recruiter' }]])
    );
    expect(await screen.findByText('Role changed')).toBeInTheDocument();
  });

  it('shows the answer when the last administrator cannot be demoted, and the role stays as it was', async () => {
    server.use(
      ...signedIn('org_admin'),
      ...team([
        http.patch(`${API}/organizations/members/:id`, () =>
          apiError(
            'This is the only active administrator, so the role cannot be changed. Make someone else an administrator first.',
            409,
            'LAST_ADMIN'
          )
        ),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/team');
    const select = await screen.findByRole('combobox', { name: 'Role of Ada Admin' });
    await user.selectOptions(select, 'recruiter');
    await user.click(screen.getByRole('button', { name: /^Change role of/ }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Change role' })
    );
    expect(await screen.findByText(/only active administrator/)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Role of Ada Admin' })).toHaveValue('org_admin')
    );
  });

  it('a member who is not an administrator sees roles but cannot change them', async () => {
    server.use(...signedIn('recruiter'), ...team());
    renderApp('/app/team');
    expect(await screen.findByText('Rae Recruiter')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /Role of/ })).toBeNull();
  });
});
