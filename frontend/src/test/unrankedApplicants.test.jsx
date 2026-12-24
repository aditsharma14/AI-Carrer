import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen } from '@testing-library/react';
import { server, http, HttpResponse, API, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';

// P2-10: applicants appear on Candidates whether or not a ranking has been run; the ones nobody has scored are marked.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const JOB = '64b0000000000000000000a1';
const OPEN_JOB = { id: JOB, title: 'Platform Engineer', status: 'open', applicantCount: 2 };

describe('candidates who are not ranked yet', () => {
  it('lists them as not ranked, with no score, and offers matching', async () => {
    server.use(
      ...signedIn('org_admin'),
      http.get(`${API}/jobs`, () => HttpResponse.json({ items: [OPEN_JOB] })),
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
              topSkills: ['go'],
            },
            {
              id: 'c2',
              applicationId: 'a2',
              status: 'applied',
              name: 'Quinn Seeker',
              ranked: false,
              score: null,
              rank: null,
              topSkills: [],
            },
          ],
        })
      )
    );
    renderApp(`/app/candidates?jobId=${JOB}`);
    expect(await screen.findByText('Quinn Seeker')).toBeInTheDocument();
    expect(screen.getByText('82% match')).toBeInTheDocument();
    expect(screen.getByText('Not ranked yet')).toBeInTheDocument();
    expect(screen.queryByText(/null%/)).not.toBeInTheDocument();
    expect(screen.getByText(/1 applicant is not ranked yet/i)).toBeInTheDocument();
    // an unranked person cannot be put into a comparison, which compares scores
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  });
});
