import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, waitFor, within, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '../app/queryClient';
import toast, { Toaster } from 'react-hot-toast';
import { server, http, HttpResponse, API, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';
import { OrgContext } from '../features/organizations/OrgContext';
import { ApplicationStatusControl } from '../features/candidate-ranking/ApplicationStatusControl';

// Actions taken on what a person SAW: a role change is confirmed first and names the role it saw; an application move names the status it saw;
// profile and organization settings send only the fields that changed. After a cancelled or refused change the select shows the real role.
beforeAll(() => server.listen(LISTEN));
afterEach(() => {
  server.resetHandlers();
  toast.remove();
});
afterAll(() => server.close());

const MEMBERS = [
  {
    membershipId: 'm1',
    id: 'u9',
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
const team = (/** @type {any[]} */ extra = []) => [
  ...extra, // first: the first handler that matches answers
  ...signedIn('org_admin'),
  http.get(`${API}/organizations/members`, () => HttpResponse.json(MEMBERS)),
  http.get(`${API}/organizations/invites`, () => HttpResponse.json({ items: [] })),
];

describe('after a role change the pending invitations are read again (P2-14)', () => {
  it("a demoted administrator's invitations are gone from the list without a reload", async () => {
    let withdrawn = false;
    const invites = () => ({
      items: withdrawn
        ? []
        : [
            {
              id: 'i1',
              email: 'new@example.test',
              role: 'recruiter',
              invitedById: 'u9',
              invitedAt: '2026-12-20T10:00:00Z',
              expiresAt: '2026-12-27T10:00:00Z',
            },
          ],
    });
    server.use(
      http.patch(`${API}/organizations/members/:id`, () => {
        withdrawn = true; // the server withdraws what a demoted administrator sent
        return HttpResponse.json({ ...MEMBERS[0], role: 'recruiter' });
      }),
      http.get(`${API}/organizations/invites`, () => HttpResponse.json(invites())),
      ...team()
    );
    const user = userEvent.setup();
    renderApp('/app/team');
    expect(await screen.findByText('new@example.test')).toBeInTheDocument();
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Role of Ada Admin' }),
      'recruiter'
    );
    await user.click(screen.getByRole('button', { name: /^Change role of/ }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Change role' })
    );
    await waitFor(() => expect(screen.queryByText('new@example.test')).toBeNull());
  });
});

describe('confirming a role change', () => {
  it("Cancel sends nothing, closes the dialog, and the select shows the member's real role", async () => {
    const patched = /** @type {any[]} */ ([]);
    server.use(
      ...team([
        http.patch(`${API}/organizations/members/:id`, async ({ request }) => {
          patched.push(await request.json());
          return HttpResponse.json({});
        }),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/team');
    const select = await screen.findByRole('combobox', { name: 'Role of Rae Recruiter' });
    await user.selectOptions(select, 'org_admin');
    await user.click(screen.getByRole('button', { name: /^Change role of/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Rae Recruiter');
    expect(dialog).toHaveTextContent(/from Recruiter to Org Admin/);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patched).toEqual([]);
    expect(screen.getByRole('combobox', { name: 'Role of Rae Recruiter' })).toHaveValue(
      'recruiter'
    );
  });

  it('Escape cancels too, and a demotion of an administrator says what they lose', async () => {
    server.use(...team());
    const user = userEvent.setup();
    renderApp('/app/team');
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Role of Ada Admin' }),
      'hiring_manager'
    );
    await user.click(screen.getByRole('button', { name: /^Change role of/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/administrator/i);
    expect(dialog).toHaveTextContent(/no longer be able to/i);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('combobox', { name: 'Role of Ada Admin' })).toHaveValue('org_admin');
  });

  it('a double click on Change role sends one request', async () => {
    const patched = /** @type {any[]} */ ([]);
    server.use(
      ...team([
        http.patch(`${API}/organizations/members/:id`, async ({ request }) => {
          patched.push(await request.json());
          return HttpResponse.json({ ...MEMBERS[1], role: 'interviewer' });
        }),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/team');
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Role of Rae Recruiter' }),
      'hiring_manager'
    );
    await user.click(screen.getByRole('button', { name: /^Change role of/ }));
    await user.dblClick(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Change role' })
    );
    await waitFor(() => expect(patched).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(patched).toHaveLength(1);
  });

  it('when the role changed meanwhile (409 STALE_EDIT) the answer is shown and the list is read again, so the select shows the real role', async () => {
    let members = MEMBERS;
    server.use(
      ...team([
        http.get(`${API}/organizations/members`, () => HttpResponse.json(members)),
        http.patch(`${API}/organizations/members/:id`, () => {
          members = [MEMBERS[0], { ...MEMBERS[1], role: 'interviewer' }];
          return HttpResponse.json(
            {
              code: 'STALE_EDIT',
              message:
                "This member's role was changed after you opened the page: it was 'recruiter', it is now 'interviewer'.",
              details: { current: { membershipId: 'm2', role: 'interviewer' } },
            },
            { status: 409 }
          );
        }),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/team');
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Role of Rae Recruiter' }),
      'org_admin'
    );
    await user.click(screen.getByRole('button', { name: /^Change role of/ }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Change role' })
    );
    expect(await screen.findByText(/changed after you opened the page/)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Role of Rae Recruiter' })).toHaveValue(
        'interviewer'
      )
    );
  });
});

describe('profile sends only what changed', () => {
  const profile = (/** @type {any[]} */ bodies) => [
    ...signedIn('seeker'),
    http.patch(`${API}/users/me`, async ({ request }) => {
      const body = /** @type {any} */ (await request.json());
      bodies.push(body);
      return HttpResponse.json({
        id: 'u1',
        name: body.name ?? 'Sam Seeker',
        email: body.email ?? 'sam@example.test',
      });
    }),
  ];
  it('a changed name is sent without the email', async () => {
    const bodies = /** @type {any[]} */ ([]);
    server.use(...profile(bodies));
    const user = userEvent.setup();
    renderApp('/app/settings/profile');
    const name = await screen.findByLabelText('Name');
    await waitFor(() => expect(name).toHaveValue('Sam Seeker'));
    await user.clear(name);
    await user.type(name, 'Sam S.');
    await user.click(screen.getAllByRole('button', { name: 'Save changes' })[0]);
    await waitFor(() => expect(bodies).toEqual([{ name: 'Sam S.' }]));
  });
  it('nothing changed: no request', async () => {
    const bodies = /** @type {any[]} */ ([]);
    server.use(...profile(bodies));
    const user = userEvent.setup();
    renderApp('/app/settings/profile');
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveValue('Sam Seeker'));
    await user.click(screen.getAllByRole('button', { name: 'Save changes' })[0]);
    await new Promise((r) => setTimeout(r, 50));
    expect(bodies).toEqual([]);
  });
});

describe('organization settings send only what changed', () => {
  it('flipping the switch sends the switch alone; renaming sends the name alone; and the next save is measured against what was saved', async () => {
    const bodies = /** @type {any[]} */ ([]);
    let org = { name: 'Acme', plan: 'free', settings: { allowSeekerSelfSignup: true } };
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/organizations/settings`, () => HttpResponse.json(org)),
      http.patch(`${API}/organizations/settings`, async ({ request }) => {
        const body = /** @type {any} */ (await request.json());
        bodies.push(body);
        org = {
          ...org,
          ...(body.name ? { name: body.name } : {}),
          settings: { ...org.settings, ...(body.settings ?? {}) },
        };
        return HttpResponse.json(org);
      })
    );
    const user = userEvent.setup();
    renderApp('/app/settings/organization');
    await user.click(await screen.findByLabelText('Allow seeker self-signup'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(bodies).toEqual([{ settings: { allowSeekerSelfSignup: false } }]));
    await user.clear(screen.getByLabelText('Organization name'));
    await user.type(screen.getByLabelText('Organization name'), 'Acme Ltd');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(bodies).toEqual([{ settings: { allowSeekerSelfSignup: false } }, { name: 'Acme Ltd' }])
    );
  });
});

describe('an application move names the status that was seen', () => {
  const renderControl = () =>
    render(
      <QueryClientProvider client={createQueryClient({ retryQueries: false })}>
        <Toaster />
        <OrgContext.Provider value={{ role: 'recruiter' }}>
          <ApplicationStatusControl jobId="j1" applicationId="a1" status="applied" />
        </OrgContext.Provider>
      </QueryClientProvider>
    );
  it('sends expectedStatus with the move, and says so when someone else moved it first', async () => {
    const bodies = /** @type {any[]} */ ([]);
    server.use(
      http.patch(`${API}/jobs/j1/applications/a1/status`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(
          {
            code: 'STALE_EDIT',
            message:
              "This application was moved by someone else after you opened it: it was 'applied', it is now 'screening'.",
            details: { current: { id: 'a1', status: 'screening' } },
          },
          { status: 409 }
        );
      })
    );
    const user = userEvent.setup();
    renderControl();
    await user.selectOptions(screen.getByLabelText('Move to stage'), 'rejected');
    await user.click(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() =>
      expect(bodies).toEqual([{ status: 'rejected', expectedStatus: 'applied' }])
    );
    expect(await screen.findByText(/moved by someone else/)).toBeInTheDocument();
  });
});
