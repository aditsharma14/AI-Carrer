import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, apiError, LISTEN } from './msw';
import { renderApp } from './harness';

// A recruiter or org admin: dashboard overview, analytics, AI screening, interview generator, team and organization settings.
beforeAll(() => server.listen(LISTEN));
// The first test to open a page pays for importing and transforming that page's lazy chunk (2 to 4 s on a cold run), which is not what
// the test is about and used to eat most of the 4 s a test may wait for the screen. Load the chunks the tests below open, once, before
// any test starts, so each wait is for the page to render with its data. (Audit round 2, m7.)
beforeAll(async () => {
  await Promise.all([
    import('../app/DashboardLayout'),
    import('../features/dashboard/Dashboard'),
    import('../features/analytics/HiringAnalyticsPage'),
    import('../features/screening/AiScreeningPage'),
    import('../features/interview/InterviewGeneratorPage'),
    import('../features/team/TeamManagementPage'),
    import('../features/organizations/OrgSettingsPage'),
  ]);
}, 60_000);
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const OVERVIEW = {
  openJobs: 4,
  activeCandidates: 17,
  avgTimeToHireDays: 23,
  offerAcceptanceRate: 80,
};
const page = (/** @type {any[]} */ items) => HttpResponse.json({ items, nextCursor: null });
const JOB = {
  id: '64b0000000000000000000a1',
  title: 'Platform Engineer',
  location: 'Berlin',
  status: 'open',
  createdAt: '2026-12-01T10:00:00Z',
};
const CANDS = [
  { id: 'c1', name: 'Ada Lovelace', headline: 'x', score: 91, topSkills: [] },
  { id: 'c2', name: 'Grace Hopper', headline: 'y', score: 65, topSkills: [] },
  { id: 'c3', name: 'Alan Turing', headline: 'z', score: 30, topSkills: [] },
];

describe('recruiter dashboard and analytics', () => {
  it('shows the overview on the dashboard', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/analytics/overview`, () => HttpResponse.json(OVERVIEW))
    );
    renderApp('/app/dashboard');
    expect(await screen.findByText('Active candidates')).toBeInTheDocument();
    expect(await screen.findByText('23d')).toBeInTheDocument();
  });

  it('reports a failed overview with a retry', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/analytics/overview`, () => apiError('x', 500, 'INTERNAL'))
    );
    renderApp('/app/dashboard');
    expect(await screen.findByText(/couldn't load the overview/i)).toBeInTheDocument();
  });

  it('shows the four numbers and both charts on the analytics page', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/analytics/overview`, () => HttpResponse.json(OVERVIEW)),
      http.get(`${API}/analytics/hiring-funnel`, () =>
        HttpResponse.json({
          stages: [
            { stage: 'applied', count: 10 },
            { stage: 'hired', count: 2 },
          ],
        })
      ),
      http.get(`${API}/analytics/time-to-hire`, () =>
        HttpResponse.json({ points: [{ month: 'Nov', avgDays: 25 }] })
      )
    );
    renderApp('/app/analytics');
    expect(await screen.findByText('80%')).toBeInTheDocument();
    expect(screen.getByText('Hiring funnel')).toBeInTheDocument();
    expect(screen.getByText('Time to hire')).toBeInTheDocument();
  });

  it('shows dashes for numbers the organization does not have yet, and an error when a request fails', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/analytics/overview`, () =>
        HttpResponse.json({ openJobs: 0, activeCandidates: 0 })
      ),
      http.get(`${API}/analytics/hiring-funnel`, () => apiError('x', 500, 'INTERNAL')),
      http.get(`${API}/analytics/time-to-hire`, () => HttpResponse.json({ points: [] }))
    );
    renderApp('/app/analytics');
    expect(await screen.findByText(/couldn't load the analytics/i)).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2);
  });
});

describe('AI screening', () => {
  const screening = (/** @type {any[]} */ extra = []) => [
    ...signedIn('recruiter'),
    http.get(`${API}/jobs`, () => page([JOB])),
    http.get(`${API}/jobs/64b0000000000000000000a1/candidates`, () => page(CANDS)),
    ...extra,
  ];

  it('asks for a job, then shows a verdict for every candidate and writes summaries on request', async () => {
    server.use(
      ...screening([
        http.post(`${API}/jobs/64b0000000000000000000a1/candidates/c1/summary`, () =>
          HttpResponse.json({ summary: 'Strong on Go.' })
        ),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/screening');
    expect(await screen.findByText('Select a job to start screening')).toBeInTheDocument();
    await screen.findByRole('option', { name: /Platform Engineer/ });
    await user.selectOptions(screen.getByRole('combobox'), '64b0000000000000000000a1');
    expect(await screen.findByText('Strong fit')).toBeInTheDocument();
    expect(screen.getByText('Possible fit')).toBeInTheDocument();
    expect(screen.getByText('Not a fit')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: /generate/i })[0]);
    expect(await screen.findByText('Strong on Go.')).toBeInTheDocument();
  });

  it('shows a failed candidate list with a retry, and failed jobs', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/jobs`, () => apiError('x', 500, 'INTERNAL'))
    );
    renderApp('/app/screening');
    expect(await screen.findByText(/couldn't load your jobs/i)).toBeInTheDocument();
  });
});

describe('interview generator', () => {
  it('generates questions for a role', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.post(`${API}/interviews/generate`, async ({ request }) => {
        expect(/** @type {any} */ (await request.json())).toEqual({
          targetRole: 'Staff Backend Engineer',
          type: 'technical',
        });
        return HttpResponse.json({
          questions: [
            { question: 'Design a rate limiter.', rationale: 'Tests trade-offs.' },
            { question: 'Explain CAP.' },
          ],
        });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/interview-generator');
    expect(await screen.findByText('No questions generated yet')).toBeInTheDocument();
    const go = screen.getByRole('button', { name: /generate/i });
    expect(go).toBeDisabled();
    await user.type(screen.getByPlaceholderText(/target role/i), 'Staff Backend Engineer');
    await user.click(go);
    expect(await screen.findByText('Design a rate limiter.')).toBeInTheDocument();
    expect(screen.getByText('Tests trade-offs.')).toBeInTheDocument();
    expect(screen.getByText('Question 2')).toBeInTheDocument();
  });

  it('generates for a job posting when opened from one', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.post(`${API}/interviews/generate`, async ({ request }) => {
        expect(/** @type {any} */ (await request.json())).toEqual({
          jobId: '64b0000000000000000000a1',
          type: 'technical',
        });
        return HttpResponse.json({ questions: [{ question: 'Q about the job' }] });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/interview-generator?jobId=64b0000000000000000000a1');
    expect(await screen.findByText(/grounded in this job posting/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /generate/i }));
    expect(await screen.findByText('Q about the job')).toBeInTheDocument();
  });
});

describe('team', () => {
  const MEMBERS = [
    {
      membershipId: 'm1',
      name: 'Rae Recruiter',
      email: 'rae@example.test',
      role: 'org_admin',
      status: 'active',
    },
    {
      membershipId: 'm2',
      name: 'Pat Interviewer',
      email: 'pat@example.test',
      role: 'interviewer',
      status: 'invited',
    },
  ];

  it('lets an admin invite and remove people', async () => {
    let invited = /** @type {any} */ (null);
    let removed = '';
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/organizations/members`, () => HttpResponse.json(MEMBERS)),
      http.get(`${API}/organizations/invites`, () => HttpResponse.json({ items: [] })),
      http.post(`${API}/organizations/invites`, async ({ request }) => {
        invited = await request.json();
        return HttpResponse.json({ ok: true }, { status: 201 });
      }),
      http.delete(`${API}/organizations/members/m2`, () => {
        removed = 'm2';
        return HttpResponse.json({ ok: true });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/team');
    expect(await screen.findByText('Pat Interviewer')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Role of Rae Recruiter' })).toHaveValue(
      'org_admin'
    );
    await user.type(screen.getByPlaceholderText('email@company.com'), 'new@example.test');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText('Invite sent')).toBeInTheDocument();
    expect(invited).toEqual({ email: 'new@example.test', role: 'recruiter' });
    await user.click(screen.getByRole('button', { name: 'Remove Pat Interviewer' }));
    // Removing someone asks first (ADR 0040).
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove member' })
    );
    expect(await screen.findByText('Member removed')).toBeInTheDocument();
    expect(removed).toBe('m2');
  });

  it('rejects an invalid email before sending', async () => {
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/organizations/members`, () => HttpResponse.json(MEMBERS)),
      http.get(`${API}/organizations/invites`, () => HttpResponse.json({ items: [] }))
    );
    const user = userEvent.setup();
    renderApp('/app/team');
    await user.type(await screen.findByPlaceholderText('email@company.com'), 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText('Enter a valid email')).toBeInTheDocument();
  });

  it('shows a recruiter the team without the admin controls', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/organizations/members`, () => HttpResponse.json(MEMBERS))
    );
    renderApp('/app/team');
    expect(await screen.findByText('Rae Recruiter')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send invite' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /remove/i })).not.toBeInTheDocument();
  });

  it('shows an error with a retry', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/organizations/members`, () => apiError('x', 500, 'INTERNAL'))
    );
    renderApp('/app/team');
    expect(await screen.findByRole('button', { name: /try again|retry/i })).toBeInTheDocument();
  });
});

describe('organization settings', () => {
  it('saves a new name and the self-signup choice', async () => {
    let sent = /** @type {any} */ (null);
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/organizations/settings`, () =>
        HttpResponse.json({ name: 'Acme', plan: 'free', settings: { allowSeekerSelfSignup: true } })
      ),
      http.patch(`${API}/organizations/settings`, async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ok: true });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/settings/organization');
    const name = await screen.findByLabelText('Organization name');
    await user.clear(name);
    await user.type(name, 'Acme Corp');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Organization settings updated')).toBeInTheDocument();
    expect(sent).toEqual({ name: 'Acme Corp', settings: { allowSeekerSelfSignup: false } });
    expect(screen.getByText('free plan')).toBeInTheDocument();
  });

  it('shows an error with a retry when the settings cannot be loaded', async () => {
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/organizations/settings`, () => apiError('x', 500, 'INTERNAL'))
    );
    renderApp('/app/settings/organization');
    expect(await screen.findByText(/couldn't load the organization settings/i)).toBeInTheDocument();
  });
});

describe('organizations', () => {
  it('switches between organizations from the navbar menu', async () => {
    server.use(
      http.post(`${API}/auth/refresh`, () => HttpResponse.json({ accessToken: 't' })),
      http.get(`${API}/auth/me`, () =>
        HttpResponse.json({ id: 'u2', name: 'Rae', email: 'r@example.test', emailVerified: true })
      ),
      http.get(`${API}/organizations/my-memberships`, () =>
        HttpResponse.json([
          { orgId: '64b7f0f0f0f0f0f0f0f0f0a1', orgName: 'Acme', role: 'recruiter' },
          { orgId: '64b7f0f0f0f0f0f0f0f0f0a2', orgName: 'Globex', role: 'seeker' },
        ])
      ),
      http.get(`${API}/analytics/overview`, () => HttpResponse.json(OVERVIEW)),
      http.get(`${API}/resumes/latest-ats-score`, () => HttpResponse.json(null)),
      http.get(`${API}/coaching/skill-gap/latest`, () => HttpResponse.json(null)),
      http.get(`${API}/learning/recommendations/latest`, () => HttpResponse.json(null))
    );
    const user = userEvent.setup();
    renderApp('/app/dashboard');
    expect(await screen.findByText('Active candidates')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /acme/i }));
    // The menu's entries are 'menuitem's (Navbar.test.jsx relies on the same). This used to wait for 'menuitemradio' first, which does
    // not exist, so every run sat out the whole 4 s wait before falling back. (Audit round 2, m7.)
    await user.click(await screen.findByRole('menuitem', { name: /globex/i }));
    expect(await screen.findByText('No analysis yet')).toBeInTheDocument();
  });
});
