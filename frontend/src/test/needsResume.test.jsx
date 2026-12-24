import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen } from '@testing-library/react';
import { server, http, API, signedIn, apiError, LISTEN } from './msw';
import { renderApp } from './harness';

// P2-08: a new seeker opens Job matching before uploading a resume. The server's sentence is exactly right; the page used to throw it
// away and show "Something went wrong / Try again".
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('job matching without a resume', () => {
  it('says to upload a resume first and links to Resumes', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/jobs/matches`, () =>
        apiError('Upload a resume before viewing job matches', 400, 'BAD_REQUEST')
      )
    );
    renderApp('/app/job-matching');
    expect(await screen.findByText('Upload a resume first')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /upload a resume/i })).toHaveAttribute(
      'href',
      '/app/resumes'
    );
    expect(screen.queryByText('Something went wrong')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /try again/i })).not.toBeInTheDocument();
  });

  it('a real failure still offers to try again', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/jobs/matches`, () => apiError('x', 500, 'INTERNAL'))
    );
    renderApp('/app/job-matching');
    expect(await screen.findByRole('button', { name: /try again/i })).toBeInTheDocument();
  });
});
