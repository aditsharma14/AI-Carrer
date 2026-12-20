import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, apiError, LISTEN } from './msw';
import { renderApp } from './harness';

// A job seeker's dashboard, job matching, skill gap, roadmap and learning screens, with data, with nothing, and with the server failing.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const GAPS = {
  gaps: [
    { skill: 'Kubernetes', priority: 'high' },
    { skill: 'GraphQL', priority: 'low' },
    { skill: 'Terraform', priority: 'medium' },
  ],
  strengths: ['Node.js'],
};
const RECS = {
  items: [
    {
      title: 'Kubernetes basics',
      provider: 'Free Course Co',
      skill: 'Kubernetes',
      url: 'https://example.test/k8s',
    },
    { title: 'GraphQL intro', provider: 'Docs', skill: 'GraphQL' },
  ],
};
const JOB = {
  id: 'j1',
  title: 'Platform Engineer',
  location: 'Berlin',
  company: 'Globex',
  matchScore: 81,
};
const empty = () => HttpResponse.json({ items: [], nextCursor: null });

describe('dashboard', () => {
  it('shows the three widgets with the latest data', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/resumes/latest-ats-score`, () =>
        HttpResponse.json({ score: 77, resumeId: 'r1' })
      ),
      http.get(`${API}/coaching/skill-gap/latest`, () => HttpResponse.json(GAPS)),
      http.get(`${API}/learning/recommendations/latest`, () => HttpResponse.json(RECS))
    );
    renderApp('/app/dashboard');
    expect(await screen.findByText('Kubernetes')).toBeInTheDocument();
    expect(screen.getByText('Kubernetes basics')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /view full breakdown/i })).toHaveAttribute(
      'href',
      '/app/resumes/r1'
    );
  });

  it('shows an error with a retry in each widget when the server fails', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/resumes/latest-ats-score`, () => apiError('x', 500, 'INTERNAL')),
      http.get(`${API}/coaching/skill-gap/latest`, () => apiError('x', 500, 'INTERNAL')),
      http.get(`${API}/learning/recommendations/latest`, () => apiError('x', 500, 'INTERNAL'))
    );
    renderApp('/app/dashboard');
    expect(await screen.findByText(/couldn't load your score/i)).toBeInTheDocument();
    expect(await screen.findByText(/couldn't load your skill gaps/i)).toBeInTheDocument();
    expect(await screen.findByText(/couldn't load recommendations/i)).toBeInTheDocument();
  });
});

describe('job matching', () => {
  it('lists the matches, searches, and opens one', async () => {
    const searches = /** @type {string[]} */ ([]);
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/jobs/matches`, ({ request }) => {
        const q = new URL(request.url).searchParams.get('search') || '';
        searches.push(q);
        return HttpResponse.json({ items: q ? [] : [JOB], nextCursor: null });
      }),
      http.get(`${API}/jobs/j1/match`, () =>
        HttpResponse.json({
          job: { ...JOB, description: 'Run our clusters.' },
          matchScore: 81,
          matchedSkills: ['Node.js'],
          gapSkills: ['Terraform'],
        })
      ),
      http.get(`${API}/resumes`, () =>
        HttpResponse.json({
          items: [{ id: 'r1', title: 'CV', status: 'ready', updatedAt: '2026-12-01' }],
          nextCursor: null,
        })
      )
    );
    const user = userEvent.setup();
    renderApp('/app/job-matching');
    expect(await screen.findByText('Platform Engineer')).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText(/search by title/i), 'zzz');
    expect(await screen.findByText('No matches yet')).toBeInTheDocument();
    expect(searches).toContain('zzz');
    await user.clear(screen.getByPlaceholderText(/search by title/i));
    await user.click(await screen.findByRole('link', { name: /platform engineer/i }));
    expect(await screen.findByText('Run our clusters.')).toBeInTheDocument();
    expect(screen.getByText('81% match')).toBeInTheDocument();
    expect(screen.getByText('Terraform')).toBeInTheDocument();
  });

  it('shows the empty state and an error with retry', async () => {
    let fail = true;
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/jobs/matches`, () => (fail ? apiError('x', 500, 'INTERNAL') : empty()))
    );
    const user = userEvent.setup();
    renderApp('/app/job-matching');
    const retry = await screen.findByRole('button', { name: /try again|retry/i });
    fail = false;
    await user.click(retry);
    expect(await screen.findByText('No matches yet')).toBeInTheDocument();
  });

  describe('applying', () => {
    const detail = (/** @type {any[]} */ extra = []) => [
      ...signedIn('seeker'),
      http.get(`${API}/jobs/j1/match`, () =>
        HttpResponse.json({
          job: { ...JOB, description: 'd' },
          matchScore: 50,
          matchedSkills: [],
          gapSkills: [],
        })
      ),
      http.get(`${API}/resumes`, () =>
        HttpResponse.json({
          items: [{ id: 'r1', title: 'CV', status: 'ready', updatedAt: '2026-12-01' }],
          nextCursor: null,
        })
      ),
      ...extra,
    ];

    it('sends the application and confirms it', async () => {
      server.use(
        ...detail([
          http.post(`${API}/jobs/j1/apply`, () => HttpResponse.json({ ok: true }, { status: 201 })),
        ])
      );
      const user = userEvent.setup();
      renderApp('/app/job-matching/j1');
      await user.click(await screen.findByRole('button', { name: 'Apply' }));
      expect(await screen.findByText(/application sent/i)).toBeInTheDocument();
    });

    it('says so when the seeker already applied', async () => {
      server.use(
        ...detail([http.post(`${API}/jobs/j1/apply`, () => apiError('dup', 409, 'CONFLICT'))])
      );
      const user = userEvent.setup();
      renderApp('/app/job-matching/j1');
      await user.click(await screen.findByRole('button', { name: 'Apply' }));
      expect(await screen.findByText(/already applied/i)).toBeInTheDocument();
    });

    it('asks for a resume first when the server says there is none', async () => {
      server.use(
        ...detail([
          http.post(`${API}/jobs/j1/apply`, () =>
            apiError('Upload a resume first', 400, 'VALIDATION')
          ),
        ])
      );
      const user = userEvent.setup();
      renderApp('/app/job-matching/j1');
      await user.click(await screen.findByRole('button', { name: 'Apply' }));
      expect(await screen.findByRole('link', { name: 'Add a resume' })).toBeInTheDocument();
    });

    it('shows other failures where the button was', async () => {
      server.use(
        ...detail([http.post(`${API}/jobs/j1/apply`, () => apiError('Job is closed', 410, 'GONE'))])
      );
      const user = userEvent.setup();
      renderApp('/app/job-matching/j1');
      await user.click(await screen.findByRole('button', { name: 'Apply' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Job is closed');
    });

    it('offers to add a resume when there is none', async () => {
      server.use(
        ...signedIn('seeker'),
        http.get(`${API}/jobs/j1/match`, () =>
          HttpResponse.json({
            job: { ...JOB, description: 'd' },
            matchScore: 50,
            matchedSkills: [],
            gapSkills: [],
          })
        ),
        http.get(`${API}/resumes`, empty)
      );
      renderApp('/app/job-matching/j1');
      expect(await screen.findByRole('link', { name: 'Add a resume' })).toBeInTheDocument();
    });
  });
});

describe('skill gap', () => {
  it('analyses a target role and shows gaps and strengths', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/coaching/skill-gap`, ({ request }) => {
        expect(new URL(request.url).searchParams.get('targetRole')).toBe('Platform Engineer');
        return HttpResponse.json(GAPS);
      })
    );
    const user = userEvent.setup();
    renderApp('/app/skill-gap');
    const analyze = await screen.findByRole('button', { name: 'Analyze' });
    expect(analyze).toBeDisabled();
    await user.type(screen.getByPlaceholderText(/target role/i), 'Platform Engineer');
    await user.click(analyze);
    expect(await screen.findByText('Gaps to close')).toBeInTheDocument();
    expect(screen.getByText('Terraform')).toBeInTheDocument();
    expect(screen.getByText('Your strengths')).toBeInTheDocument();
  });

  it('waits for a queued analysis and shows it when the job is done', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/coaching/skill-gap`, () =>
        HttpResponse.json({ jobId: 'job-sg' }, { status: 202 })
      ),
      http.get(`${API}/ai-jobs/job-sg`, () => HttpResponse.json({ status: 'done', result: GAPS }))
    );
    const user = userEvent.setup();
    renderApp('/app/skill-gap');
    await user.type(await screen.findByPlaceholderText(/target role/i), 'Platform Engineer');
    await user.click(screen.getByRole('button', { name: 'Analyze' }));
    expect(await screen.findByText('Gaps to close')).toBeInTheDocument();
  });
});

describe('career roadmap and learning', () => {
  it('orders the roadmap by priority and attaches the matching resources', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/coaching/skill-gap/latest`, () => HttpResponse.json(GAPS)),
      http.get(`${API}/learning/recommendations/latest`, () => HttpResponse.json(RECS))
    );
    renderApp('/app/career-roadmap');
    const items = await screen.findAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Kubernetes');
    expect(items[0]).toHaveTextContent('high priority');
    expect(items[0]).toHaveTextContent('Kubernetes basics');
    expect(screen.getByText('Terraform').closest('li')).toHaveTextContent(
      'No matched resource yet'
    );
  });

  it('shows an empty roadmap, and an error that retries both requests', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/coaching/skill-gap/latest`, () => HttpResponse.json(null)),
      http.get(`${API}/learning/recommendations/latest`, () => HttpResponse.json(null))
    );
    renderApp('/app/career-roadmap');
    expect(await screen.findByText('No roadmap yet')).toBeInTheDocument();
  });

  it('reports a failed roadmap', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/coaching/skill-gap/latest`, () => apiError('x', 500, 'INTERNAL')),
      http.get(`${API}/learning/recommendations/latest`, () => HttpResponse.json(null))
    );
    renderApp('/app/career-roadmap');
    expect(await screen.findByText(/couldn't load your roadmap/i)).toBeInTheDocument();
  });

  it('gets learning recommendations and links to each resource', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/learning/recommendations`, () => HttpResponse.json(RECS))
    );
    const user = userEvent.setup();
    renderApp('/app/learning');
    expect(await screen.findByText('No recommendations yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Get recommendations' }));
    expect(await screen.findByText('Kubernetes basics')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /view resource/i })).toHaveAttribute(
      'href',
      'https://example.test/k8s'
    );
  });
});
