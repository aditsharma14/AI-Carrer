import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, LISTEN, USERS } from './msw';
import { renderApp } from './harness';
import { Button } from '../shared/components/Button';
import { render } from '@testing-library/react';

// S-2, S-4, S-5 from the Phase 2 walk, each tested before it was fixed.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('S-5: job pickers', () => {
  const jobs = [
    { id: '64b0000000000000000000a1', title: 'Open role', status: 'open' },
    { id: '64b0000000000000000000a2', title: 'Draft role', status: 'draft' },
    { id: '64b0000000000000000000a3', title: 'Closed role', status: 'closed' },
  ];

  it('candidate search offers jobs people can have applied to (open, closed), not drafts', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/jobs`, () => HttpResponse.json({ items: jobs }))
    );
    renderApp('/app/candidate-search');
    const picker = await screen.findByRole('combobox', { name: 'Only this job' });
    await waitFor(() => expect(within(picker).getByText('Open role')).toBeInTheDocument());
    expect(within(picker).getByText('Closed role')).toBeInTheDocument();
    expect(within(picker).queryByText('Draft role')).not.toBeInTheDocument();
  });

  it('screening asks the API for open jobs only', async () => {
    const asked = /** @type {URL[]} */ ([]);
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/jobs`, ({ request }) => {
        asked.push(new URL(request.url));
        return HttpResponse.json({ items: jobs.filter((j) => j.status === 'open') });
      })
    );
    renderApp('/app/screening');
    await waitFor(() => expect(asked.length).toBeGreaterThan(0));
    expect(asked[0].searchParams.get('status')).toBe('open');
  });
});

describe('S-4: a button that is working says so', () => {
  it('is busy to assistive technology while loading, and not otherwise', () => {
    const { rerender } = render(<Button loading>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('aria-busy', 'true');
    rerender(<Button>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-busy');
  });
});

describe('S-2: an administrator demoted while a page is open', () => {
  it('is told they may not, and the page stops offering what they may not do', async () => {
    let demoted = false;
    server.use(
      http.post(`${API}/auth/refresh`, () => HttpResponse.json({ accessToken: 'test-token' })),
      http.get(`${API}/auth/me`, () => HttpResponse.json(USERS.recruiter)),
      http.get(`${API}/notifications/unread-count`, () => HttpResponse.json({ count: 0 })),
      http.get(`${API}/organizations/my-memberships`, () =>
        HttpResponse.json([
          { orgId: 'o1', orgName: 'Acme', role: demoted ? 'recruiter' : 'org_admin' },
        ])
      ),
      http.get(`${API}/organizations/settings`, () =>
        HttpResponse.json({ name: 'Acme', plan: 'free', settings: { allowSeekerSelfSignup: true } })
      ),
      http.patch(`${API}/organizations/settings`, () => {
        demoted = true; // the demotion happens while the page is open
        return HttpResponse.json(
          { code: 'FORBIDDEN', message: "Role 'recruiter' lacks capability 'org:manage'" },
          { status: 403 }
        );
      })
    );
    const user = userEvent.setup();
    renderApp('/app/settings/organization');
    const name = await screen.findByLabelText('Organization name');
    await user.clear(name);
    await user.type(name, 'Renamed');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/do not have permission/i)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
    );
    expect(screen.getByText(/only an administrator can change/i)).toBeInTheDocument();
  });
});
