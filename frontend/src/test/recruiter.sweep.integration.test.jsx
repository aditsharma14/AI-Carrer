import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';

// Two screens for routes that had no caller in the web app (docs/UNUSED_CODE_SWEEP.md): candidate search for recruiters and the
// feedback notes for an administrator.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('candidate search', () => {
  const RESULT = {
    mode: 'hybrid',
    degraded: null,
    searched: 2,
    nameMatches: [],
    items: [
      {
        candidateId: 'c1',
        applicationId: 'a1',
        jobId: 'j1',
        status: 'screening',
        name: 'Sam Seeker',
        rank: 1,
        score: 0.03,
        matchedSkills: ['node.js', 'mongodb'],
        resumeFlagged: false,
        evidence: [],
      },
    ],
  };

  it('searches the people who applied and links each result to the candidate', async () => {
    const asked = /** @type {URLSearchParams[]} */ ([]);
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/jobs`, () => HttpResponse.json({ items: [], nextCursor: null })),
      http.get(`${API}/candidates/search`, ({ request }) => {
        asked.push(new URL(request.url).searchParams);
        return HttpResponse.json(RESULT);
      })
    );
    const user = userEvent.setup();
    renderApp('/app/candidate-search');
    await user.type(await screen.findByLabelText('Search candidates'), 'node.js backend');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    const link = await screen.findByRole('link', { name: /Sam Seeker/ });
    expect(link).toHaveAttribute('href', '/app/candidates/c1?jobId=j1');
    expect(screen.getByText('node.js')).toBeInTheDocument();
    expect(screen.getByText('Screening')).toBeInTheDocument();
    expect(asked[0].get('q')).toBe('node.js backend');
  });

  it('says when the meaning-based part is unavailable, and when nobody matches', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/jobs`, () => HttpResponse.json({ items: [], nextCursor: null })),
      http.get(`${API}/candidates/search`, () =>
        HttpResponse.json({
          mode: 'lexical',
          degraded: { semantic: false, reason: 'embedding_unavailable' },
          searched: 0,
          nameMatches: [],
          items: [],
        })
      )
    );
    const user = userEvent.setup();
    renderApp('/app/candidate-search');
    await user.type(await screen.findByLabelText('Search candidates'), 'rust');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText(/keywords only/i)).toBeInTheDocument();
    expect(screen.getByText('No candidates match')).toBeInTheDocument();
  });
});

describe('feedback notes', () => {
  it('lists the notes people left, for an administrator', async () => {
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/feedback`, () =>
        HttpResponse.json({
          items: [
            {
              id: 'f1',
              message: 'The job form is clear.',
              rating: 5,
              page: '/app/jobs/new',
              createdAt: '2026-12-22T10:00:00Z',
            },
            {
              id: 'f2',
              message: 'Where is my history?',
              rating: null,
              page: null,
              createdAt: '2026-12-21T10:00:00Z',
            },
          ],
        })
      )
    );
    renderApp('/app/feedback');
    expect(await screen.findByRole('heading', { name: 'Feedback' })).toBeInTheDocument();
    expect(await screen.findByText('The job form is clear.')).toBeInTheDocument();
    expect(screen.getByText('Where is my history?')).toBeInTheDocument();
    expect(screen.getByText('5 / 5')).toBeInTheDocument();
    expect(screen.getByText('/app/jobs/new')).toBeInTheDocument();
  });

  it('is not for a recruiter', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/feedback`, () => HttpResponse.json({ items: [] }))
    );
    renderApp('/app/feedback');
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Feedback' })).toBeNull());
    expect(screen.queryByRole('link', { name: 'Feedback' })).toBeNull();
  });
});
