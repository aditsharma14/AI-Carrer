import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, within } from '@testing-library/react';
import { server, http, HttpResponse, API, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';

// P2-04: an interviewer sees one honest page instead of a menu of pages that all answer 403, and the team page no longer offers the role.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const asInterviewer = () => [
  http.get(`${API}/organizations/my-memberships`, () =>
    HttpResponse.json([{ orgId: 'o1', orgName: 'Acme', role: 'interviewer' }])
  ),
  ...signedIn('recruiter').filter((h) => !String(h.info.path).includes('my-memberships')),
  http.get(`${API}/invites`, () => HttpResponse.json({ items: [] })),
];

describe('an existing interviewer', () => {
  it('lands on a page that says nothing is assigned, with a menu that has no dead ends', async () => {
    server.use(...asInterviewer());
    renderApp('/app/dashboard');
    expect(await screen.findByText('Nothing is assigned to you.')).toBeInTheDocument();
    const nav = screen.getAllByRole('navigation')[0];
    expect(within(nav).queryByRole('link', { name: 'Jobs' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Candidates' })).toBeNull();
    expect(within(nav).getByRole('link', { name: 'Profile' })).toBeInTheDocument();
  });

  it('is sent back to the dashboard from a hiring page instead of a page of errors', async () => {
    server.use(...asInterviewer());
    renderApp('/app/jobs');
    expect(await screen.findByText('Nothing is assigned to you.')).toBeInTheDocument();
  });
});

describe('the team page', () => {
  it('offers no interviewer role to invite, and still names the role of a person who has it', async () => {
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/organizations/members`, () =>
        HttpResponse.json([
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
            id: 'u3',
            name: 'Ivy Interviewer',
            email: 'ivy@example.test',
            role: 'interviewer',
            status: 'active',
          },
        ])
      ),
      http.get(`${API}/organizations/invites`, () => HttpResponse.json({ items: [] }))
    );
    renderApp('/app/team');
    const own = await screen.findByRole('combobox', { name: 'Role of Ivy Interviewer' });
    expect(own).toHaveValue('interviewer');
    // The role is there for the person who has it, not as a choice for anyone else.
    const adas = screen.getByRole('combobox', { name: 'Role of Ada Admin' });
    expect(within(adas).queryByRole('option', { name: 'Interviewer' })).toBeNull();
    const roleSelects = screen.getAllByRole('combobox');
    const invite = roleSelects[0]; // the invite form comes before the table
    expect(within(invite).queryByRole('option', { name: 'Interviewer' })).toBeNull();
  });
});
