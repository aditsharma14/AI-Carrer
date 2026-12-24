import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';

// When an administrator is demoted or removed, the invitations they sent are withdrawn (server rule, ADR 0041). The dialogs say how many.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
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
    name: 'Bo Admin',
    email: 'bo@example.test',
    role: 'org_admin',
    status: 'active',
  },
  {
    membershipId: 'm3',
    id: 'u3',
    name: 'Rae Recruiter',
    email: 'rae@example.test',
    role: 'recruiter',
    status: 'active',
  },
];
const invite = (/** @type {string} */ id, /** @type {string|null} */ by) => ({
  id,
  email: `${id}@example.test`,
  role: 'recruiter',
  invitedById: by,
  invitedAt: '2026-12-20T10:00:00Z',
  expiresAt: '2026-12-27T10:00:00Z',
});
const team = (/** @type {any[]} */ items) => [
  ...signedIn('org_admin'),
  http.get(`${API}/organizations/members`, () => HttpResponse.json(MEMBERS)),
  http.get(`${API}/organizations/invites`, () => HttpResponse.json({ items })),
];

describe('the dialogs say how many invitations will be withdrawn', () => {
  it('demoting an administrator who sent two: says 2, counting only theirs', async () => {
    server.use(...team([invite('a', 'u2'), invite('b', 'u2'), invite('c', 'u9')]));
    const user = userEvent.setup();
    renderApp('/app/team');
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Role of Bo Admin' }),
      'recruiter'
    );
    await user.click(screen.getByRole('button', { name: /^Change role of/ }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      '2 pending invitations they sent will be withdrawn.'
    );
  });

  it('says "1 pending invitation" for one, and nothing when they sent none', async () => {
    server.use(...team([invite('a', 'u2')]));
    const user = userEvent.setup();
    renderApp('/app/team');
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Role of Bo Admin' }),
      'recruiter'
    );
    await user.click(screen.getByRole('button', { name: /^Change role of/ }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      '1 pending invitation they sent will be withdrawn.'
    );
  });

  it('a demotion of an administrator who sent none does not mention invitations', async () => {
    server.use(...team([invite('a', 'u9')]));
    const user = userEvent.setup();
    renderApp('/app/team');
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Role of Bo Admin' }),
      'recruiter'
    );
    await user.click(screen.getByRole('button', { name: /^Change role of/ }));
    expect(await screen.findByRole('dialog')).not.toHaveTextContent(/withdrawn/);
  });

  it('removing a member who sent invitations says how many', async () => {
    server.use(...team([invite('a', 'u2'), invite('b', 'u2'), invite('c', 'u2')]));
    const user = userEvent.setup();
    renderApp('/app/team');
    await user.click(await screen.findByRole('button', { name: 'Remove Bo Admin' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent(
      '3 pending invitations they sent will be withdrawn.'
    );
  });
});
