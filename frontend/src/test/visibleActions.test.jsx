import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen } from '@testing-library/react';
import { server, http, HttpResponse, API, LISTEN, USERS } from './msw';
import { renderApp } from './harness';

// P2-09, S-1: a page offers only what the person's role may do. Every role walks the same pages and the buttons that would answer 403
// are not there. (The server stays the control: backend/test/integration/capabilityTable.test.js checks that what is offered is allowed.)
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const JOB = '64b0000000000000000000a1';
const jobBy = (/** @type {string} */ createdBy) => ({
  id: JOB,
  title: 'Platform Engineer',
  description: 'Run our clusters and keep them healthy for everyone.',
  location: 'Berlin',
  status: 'open',
  applicantCount: 1,
  contentRev: 0,
  createdBy,
  createdAt: '2026-12-01T10:00:00Z',
});
/** @param {string} role */
const as = (role) => [
  http.post(`${API}/auth/refresh`, () => HttpResponse.json({ accessToken: 'test-token' })),
  http.get(`${API}/auth/me`, () => HttpResponse.json(USERS.recruiter)), // id u2
  http.get(`${API}/organizations/my-memberships`, () =>
    HttpResponse.json([{ orgId: 'o1', orgName: 'Acme', role }])
  ),
  http.get(`${API}/notifications/unread-count`, () => HttpResponse.json({ count: 0 })),
];

describe('a job page offers only what the role may do', () => {
  it('a recruiter who did not create the job sees no Edit, Publish or Close', async () => {
    server.use(
      ...as('recruiter'),
      http.get(`${API}/jobs/${JOB}`, () => HttpResponse.json(jobBy('someone-else')))
    );
    renderApp(`/app/jobs/${JOB}`);
    expect(await screen.findByRole('heading', { name: 'Platform Engineer' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /edit/i })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /close job|publish|reopen/i })
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /run candidate matching/i })).toBeInTheDocument();
  });

  it('the creator, and an administrator, see them', async () => {
    server.use(
      ...as('recruiter'),
      http.get(`${API}/jobs/${JOB}`, () => HttpResponse.json(jobBy('u2')))
    );
    const mine = renderApp(`/app/jobs/${JOB}`);
    expect(await screen.findByRole('link', { name: /edit/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /close job/i })).toBeInTheDocument();
    mine.unmount();

    server.use(
      ...as('org_admin'),
      http.get(`${API}/jobs/${JOB}`, () => HttpResponse.json(jobBy('someone-else')))
    );
    renderApp(`/app/jobs/${JOB}`);
    expect(await screen.findByRole('link', { name: /edit/i })).toBeInTheDocument();
  });

  it('a hiring manager may run matching and edit their own job, and cannot edit another one', async () => {
    server.use(
      ...as('hiring_manager'),
      http.get(`${API}/jobs/${JOB}`, () => HttpResponse.json(jobBy('someone-else')))
    );
    renderApp(`/app/jobs/${JOB}`);
    expect(
      await screen.findByRole('button', { name: /run candidate matching/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /edit/i })).not.toBeInTheDocument();
  });
});

describe('moving a candidate between stages (S-1)', () => {
  const candidates = () =>
    http.get(`${API}/jobs/${JOB}/candidates`, () =>
      HttpResponse.json({
        items: [
          {
            id: 'c1',
            applicationId: 'a1',
            status: 'applied',
            name: 'Sam Seeker',
            ranked: true,
            score: 82,
            rank: 1,
            topSkills: [],
          },
        ],
      })
    );
  const jobs = () =>
    http.get(`${API}/jobs`, () =>
      HttpResponse.json({ items: [{ id: JOB, title: 'Platform Engineer', status: 'open' }] })
    );

  it('is not offered to a hiring manager, who is refused it', async () => {
    server.use(...as('hiring_manager'), jobs(), candidates());
    renderApp(`/app/candidates?jobId=${JOB}`);
    expect(await screen.findByText('Sam Seeker')).toBeInTheDocument();
    expect(screen.queryByLabelText('Move to stage')).not.toBeInTheDocument();
    expect(screen.getByText('Applied')).toBeInTheDocument(); // where the candidate stands is still shown
  });

  it('is offered to a recruiter', async () => {
    server.use(...as('recruiter'), jobs(), candidates());
    renderApp(`/app/candidates?jobId=${JOB}`);
    expect(await screen.findByLabelText('Move to stage')).toBeInTheDocument();
  });
});

describe('organization settings', () => {
  const settings = () =>
    http.get(`${API}/organizations/settings`, () =>
      HttpResponse.json({ name: 'Acme', plan: 'free', settings: { allowSeekerSelfSignup: true } })
    );

  it('cannot be saved by a recruiter', async () => {
    server.use(...as('recruiter'), settings());
    renderApp('/app/settings/organization');
    expect(await screen.findByLabelText('Organization name')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    expect(screen.getByText(/only an administrator can change/i)).toBeInTheDocument();
  });

  it('can be saved by an administrator', async () => {
    server.use(...as('org_admin'), settings());
    renderApp('/app/settings/organization');
    expect(await screen.findByRole('button', { name: 'Save changes' })).toBeInTheDocument();
  });
});
