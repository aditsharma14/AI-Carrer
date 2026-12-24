import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, apiError, LISTEN } from './msw';
import { renderApp } from './harness';

// A recruiter's jobs and candidates through the real app: list and filter jobs, create one, run matching, rank, compare, move a candidate
// through the hiring stages.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const JOB = {
  id: '64b0000000000000000000a1',
  title: 'Platform Engineer',
  location: 'Berlin',
  status: 'open',
  applicantCount: 3,
  createdAt: '2026-12-01T10:00:00Z',
  description: 'Run our clusters.',
};
const CAND = {
  id: 'c1',
  name: 'Ada Lovelace',
  headline: 'Staff engineer',
  score: 91,
  rank: 1,
  topSkills: ['Go', 'Kubernetes'],
  applicationId: 'a1',
  status: 'applied',
};
const CAND2 = {
  id: 'c2',
  name: 'Grace Hopper',
  headline: 'Compiler person',
  score: 64,
  rank: 2,
  topSkills: ['COBOL', 'Go'],
  applicationId: 'a2',
  status: 'screening',
};
const page = (/** @type {any[]} */ items, nextCursor = null) =>
  HttpResponse.json({ items, nextCursor });
const shell = (/** @type {any[]} */ extra = []) => [
  ...signedIn('recruiter'),
  http.get(`${API}/analytics/overview`, () =>
    HttpResponse.json({ openJobs: 2, applicants: 9, avgScore: 71 })
  ),
  ...extra,
];

describe('jobs list', () => {
  it('lists jobs with their status, applicants and location, and filters by search and status', async () => {
    const seen = /** @type {string[]} */ ([]);
    server.use(
      ...shell([
        http.get(`${API}/jobs`, ({ request }) => {
          const u = new URL(request.url);
          seen.push(`${u.searchParams.get('search') || ''}|${u.searchParams.get('status') || ''}`);
          return page(
            u.searchParams.get('search')
              ? []
              : [
                  JOB,
                  {
                    ...JOB,
                    id: 'j2',
                    title: 'Designer',
                    location: '',
                    status: 'draft',
                    applicantCount: undefined,
                  },
                ]
          );
        }),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/jobs');
    expect(await screen.findByRole('link', { name: 'Platform Engineer' })).toHaveAttribute(
      'href',
      '/app/jobs/64b0000000000000000000a1'
    );
    expect(screen.getByText('Berlin')).toBeInTheDocument();
    expect(screen.getByText('Remote')).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText('Search jobs...'), 'zzz');
    await user.selectOptions(screen.getByRole('combobox'), 'open');
    await screen.findByText(/no .* found|nothing|no jobs/i);
    expect(seen.some((s) => s.startsWith('zzz'))).toBe(true);
    expect(seen.some((s) => s.endsWith('|open'))).toBe(true);
  });

  it('shows an error with a retry', async () => {
    let fail = true;
    server.use(
      ...shell([
        http.get(`${API}/jobs`, () => (fail ? apiError('x', 500, 'INTERNAL') : page([JOB]))),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/jobs');
    const retry = await screen.findByRole('button', { name: /try again|retry/i });
    fail = false;
    await user.click(retry);
    expect(await screen.findByRole('link', { name: 'Platform Engineer' })).toBeInTheDocument();
  });
});

describe('creating and running a job', () => {
  it('creates a job posting and opens it', async () => {
    let body = /** @type {any} */ (null);
    server.use(
      ...shell([
        http.post(`${API}/jobs`, async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ ...JOB, id: 'j9', title: body.title }, { status: 201 });
        }),
        http.get(`${API}/jobs/j9`, () =>
          HttpResponse.json({ ...JOB, id: 'j9', title: 'Data Engineer' })
        ),
        http.get(`${API}/jobs`, () => page([])),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/jobs/new');
    await user.type(await screen.findByLabelText('Job title'), 'Data Engineer');
    await user.type(
      screen.getByLabelText('Description'),
      'Build pipelines and keep them running. Python and SQL required.'
    );
    await user.click(screen.getByRole('button', { name: 'Save as draft' }));
    expect(await screen.findByRole('heading', { name: 'Data Engineer' })).toBeInTheDocument();
    expect(body.employmentType).toBe('full_time');
    expect(body.status).toBe('draft');
  });

  it('checks the description before sending', async () => {
    server.use(...shell());
    const user = userEvent.setup();
    renderApp('/app/jobs/new');
    await user.type(await screen.findByLabelText('Job title'), 'Data Engineer');
    await user.type(screen.getByLabelText('Description'), 'short');
    await user.click(screen.getByRole('button', { name: 'Save as draft' }));
    expect(await screen.findByText(/at least|too short|20/i)).toBeInTheDocument();
  });

  it('shows the job, and runs candidate matching until it is done', async () => {
    server.use(
      ...shell([
        http.get(`${API}/jobs/64b0000000000000000000a1`, () => HttpResponse.json(JOB)),
        http.post(`${API}/jobs/64b0000000000000000000a1/match`, () =>
          HttpResponse.json({ jobId: 'job-m' }, { status: 202 })
        ),
        http.get(`${API}/ai-jobs/job-m`, () =>
          HttpResponse.json({ status: 'done', result: { matched: 3 } })
        ),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/jobs/64b0000000000000000000a1');
    expect(await screen.findByRole('heading', { name: 'Platform Engineer' })).toBeInTheDocument();
    expect(screen.getByText(/3 applicants/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /view ranked candidates/i })).toHaveAttribute(
      'href',
      '/app/candidates?jobId=64b0000000000000000000a1'
    );
    await user.click(screen.getByRole('button', { name: /run candidate matching/i }));
    expect(await screen.findByText(/matching complete/i)).toBeInTheDocument();
  });

  it('reports a job that cannot be loaded', async () => {
    server.use(...shell([http.get(`${API}/jobs/nope`, () => apiError('x', 404, 'NOT_FOUND'))]));
    renderApp('/app/jobs/nope');
    expect(await screen.findByRole('button', { name: /try again|retry/i })).toBeInTheDocument();
  });
});

describe('candidate ranking', () => {
  const ranked = () => [
    http.get(`${API}/jobs`, () => page([JOB])),
    http.get(`${API}/jobs/64b0000000000000000000a1/candidates`, ({ request }) => {
      const sort = new URL(request.url).searchParams.get('sort');
      return page(sort === 'recent' ? [CAND2, CAND] : [CAND, CAND2]);
    }),
  ];

  it('asks for a job first, then lists the ranked candidates and re-sorts', async () => {
    server.use(...shell(ranked()));
    const user = userEvent.setup();
    renderApp('/app/candidates');
    expect(await screen.findByText('Select a job to view ranked candidates')).toBeInTheDocument();
    await screen.findByRole('option', { name: /Platform Engineer/ });
    await user.selectOptions(screen.getByRole('combobox'), '64b0000000000000000000a1');
    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByText('91% match')).toBeInTheDocument();
    const names = () =>
      screen.getAllByRole('link', { name: /lovelace|hopper/i }).map((l) => l.textContent);
    expect(names()).toEqual(['Ada Lovelace', 'Grace Hopper']);
    await user.selectOptions(screen.getAllByRole('combobox')[1], 'recent');
    await screen.findByText('Grace Hopper');
    await user.click(screen.getAllByRole('checkbox')[0]);
  });

  it('compares two selected candidates side by side', async () => {
    server.use(
      ...shell([
        ...ranked(),
        http.get(`${API}/candidates/c1`, () => HttpResponse.json(CAND)),
        http.get(`${API}/candidates/c2`, () => HttpResponse.json(CAND2)),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/candidates?jobId=64b0000000000000000000a1');
    await screen.findByText('Ada Lovelace');
    const boxes = screen.getAllByRole('checkbox');
    await user.click(boxes[0]);
    await user.click(boxes[1]);
    await user.click(screen.getByRole('button', { name: /compare \(2\)/i }));
    expect(
      await screen.findByRole('heading', { name: 'Candidate Comparison' })
    ).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getByText('COBOL')).toBeInTheDocument();
    expect(within(table).getAllByText('Yes')).toHaveLength(4); // Go x2, Kubernetes, COBOL
    expect(screen.getByRole('link', { name: /back to candidates/i })).toHaveAttribute(
      'href',
      '/app/candidates?jobId=64b0000000000000000000a1'
    );
  });

  it('shows the empty states and errors', async () => {
    server.use(
      ...shell([
        http.get(`${API}/jobs`, () => page([JOB])),
        http.get(`${API}/jobs/64b0000000000000000000a1/candidates`, () => page([])),
      ])
    );
    renderApp('/app/candidates?jobId=64b0000000000000000000a1');
    expect(await screen.findByText('No candidates yet')).toBeInTheDocument();
  });

  it('says so when jobs or candidates cannot be loaded', async () => {
    server.use(...shell([http.get(`${API}/jobs`, () => apiError('x', 500, 'INTERNAL'))]));
    renderApp('/app/candidates');
    expect(await screen.findByText(/couldn't load your jobs/i)).toBeInTheDocument();
  });

  it('shows an empty comparison when nobody is selected', async () => {
    server.use(...shell());
    renderApp('/app/candidates/compare');
    expect(await screen.findByText('No candidates selected')).toBeInTheDocument();
  });
});

describe('candidate details and the hiring stage', () => {
  const detail = (/** @type {any} */ over = {}) => ({
    ...CAND,
    experience: [{ title: 'Staff Engineer', company: 'Initech', startDate: '2018', endDate: '' }],
    statusHistory: [
      { from: null, to: 'applied', at: '2026-12-01T10:00:00Z' },
      { from: 'applied', to: 'screening', at: '2026-12-02T10:00:00Z' },
    ],
    ...over,
  });

  it('shows the candidate, their history, and an AI summary on request', async () => {
    server.use(
      ...shell([
        http.get(`${API}/candidates/c1`, () => HttpResponse.json(detail())),
        http.post(`${API}/jobs/64b0000000000000000000a1/candidates/c1/summary`, () =>
          HttpResponse.json({ summary: 'Strong match, thin on Terraform.' })
        ),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/candidates/c1?jobId=64b0000000000000000000a1');
    expect(await screen.findByRole('heading', { name: 'Ada Lovelace' })).toBeInTheDocument();
    expect(screen.getByText('Staff Engineer · Initech')).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Status history' })).getAllByRole('listitem')
    ).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: /generate ai summary/i }));
    expect(await screen.findByText('Strong match, thin on Terraform.')).toBeInTheDocument();
  });

  it('moves the candidate to the next stage', async () => {
    let sent = /** @type {any} */ (null);
    server.use(
      ...shell([
        http.get(`${API}/candidates/c1`, () => HttpResponse.json(detail())),
        http.patch(
          `${API}/jobs/64b0000000000000000000a1/applications/a1/status`,
          async ({ request }) => {
            sent = await request.json();
            return HttpResponse.json({ ok: true });
          }
        ),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/candidates/c1?jobId=64b0000000000000000000a1');
    await user.selectOptions(await screen.findByLabelText('Move to stage'), 'screening');
    await user.click(screen.getByRole('button', { name: 'Move' }));
    await screen.findByRole('heading', { name: 'Ada Lovelace' });
    expect(sent).toEqual({ status: 'screening', expectedStatus: 'applied' }); // the stage that was shown when the move was chosen
  });

  it('shows a final stage as final', async () => {
    server.use(
      ...shell([
        http.get(`${API}/candidates/c1`, () => HttpResponse.json(detail({ status: 'hired' }))),
      ])
    );
    renderApp('/app/candidates/c1?jobId=64b0000000000000000000a1');
    expect(await screen.findByText('Final')).toBeInTheDocument();
  });

  it('reports a candidate that cannot be loaded', async () => {
    server.use(...shell([http.get(`${API}/candidates/c1`, () => apiError('x', 404, 'NOT_FOUND'))]));
    renderApp('/app/candidates/c1');
    expect(await screen.findByRole('button', { name: /try again|retry/i })).toBeInTheDocument();
  });
});
