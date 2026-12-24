import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';

// P2-17: a keyboard or screen-reader user moving through the options of a member's role must not have a dialog open on every option.
// Choosing a role only prepares the change; a button applies it, and that opens the confirmation.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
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

describe('changing a member role', () => {
  it('opens nothing when an option is chosen, and asks only after the button', async () => {
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/organizations/members`, () => HttpResponse.json(MEMBERS)),
      http.get(`${API}/organizations/invites`, () => HttpResponse.json({ items: [] }))
    );
    const user = userEvent.setup();
    renderApp('/app/team');
    const select = await screen.findByRole('combobox', { name: 'Role of Rae Recruiter' });
    expect(screen.queryByRole('button', { name: /^Change role of/ })).not.toBeInTheDocument();

    await user.selectOptions(select, 'hiring_manager');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(select).toHaveValue('hiring_manager');

    await user.click(screen.getByRole('button', { name: 'Change role of Rae Recruiter' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Rae Recruiter/)).toBeInTheDocument();
  });

  it('choosing the role they already have offers nothing', async () => {
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/organizations/members`, () => HttpResponse.json(MEMBERS)),
      http.get(`${API}/organizations/invites`, () => HttpResponse.json({ items: [] }))
    );
    const user = userEvent.setup();
    renderApp('/app/team');
    const select = await screen.findByRole('combobox', { name: 'Role of Rae Recruiter' });
    await user.selectOptions(select, 'hiring_manager');
    await user.selectOptions(select, 'recruiter');
    expect(screen.queryByRole('button', { name: /^Change role of/ })).not.toBeInTheDocument();
  });
});
