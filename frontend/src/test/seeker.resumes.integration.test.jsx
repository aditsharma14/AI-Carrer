import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, apiError, LISTEN } from './msw';
import { renderApp } from './harness';

// A job seeker's resume screens end to end: list, upload, build by hand, open one, run the AI review and the ATS score, edit, delete.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const RESUME = {
  id: 'r1',
  title: 'Backend engineer resume',
  status: 'ready',
  updatedAt: '2026-12-01T10:00:00Z',
  structuredData: {
    summary: 'Seven years building APIs.',
    skills: ['Node.js', 'MongoDB'],
    experience: [
      {
        title: 'Engineer',
        company: 'Acme',
        startDate: '2020-01',
        endDate: '',
        description: 'Built the billing API.',
      },
    ],
    education: [{ school: 'State University', degree: 'BSc', year: '2016' }],
  },
};
const shell = () => [
  ...signedIn('seeker'),
  http.get(`${API}/resumes/latest-ats-score`, () => HttpResponse.json(null)),
  http.get(`${API}/coaching/skill-gap/latest`, () => HttpResponse.json(null)),
  http.get(`${API}/learning/recommendations/latest`, () => HttpResponse.json(null)),
];

describe('resume list', () => {
  it('lists resumes with their status and links to each', async () => {
    server.use(
      ...shell(),
      http.get(`${API}/resumes`, () =>
        HttpResponse.json({
          items: [RESUME, { ...RESUME, id: 'r2', title: 'Second', status: 'processing' }],
          nextCursor: null,
        })
      )
    );
    renderApp('/app/resumes');
    expect(await screen.findByRole('link', { name: /backend engineer resume/i })).toHaveAttribute(
      'href',
      '/app/resumes/r1'
    );
    expect(screen.getByText('processing')).toBeInTheDocument();
  });

  it('shows the empty state, and an error with a retry that works', async () => {
    let fail = true;
    server.use(
      ...shell(),
      http.get(`${API}/resumes`, () =>
        fail
          ? apiError('boom', 500, 'INTERNAL')
          : HttpResponse.json({ items: [], nextCursor: null })
      )
    );
    const user = userEvent.setup();
    renderApp('/app/resumes');
    const retry = await screen.findByRole('button', { name: /try again|retry/i });
    fail = false;
    await user.click(retry);
    expect(await screen.findByText('No resumes yet')).toBeInTheDocument();
  });

  it('loads the next page on request', async () => {
    server.use(
      ...shell(),
      http.get(`${API}/resumes`, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor');
        return cursor
          ? HttpResponse.json({
              items: [{ ...RESUME, id: 'r9', title: 'Older resume' }],
              nextCursor: null,
            })
          : HttpResponse.json({ items: [RESUME], nextCursor: 'c1' });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/resumes');
    await screen.findByRole('link', { name: /backend engineer resume/i });
    await user.click(screen.getByRole('button', { name: /load more/i }));
    expect(await screen.findByRole('link', { name: /older resume/i })).toBeInTheDocument();
  });

  it('uploads a file chosen in the picker and says parsing started', async () => {
    let uploaded = '';
    server.use(
      ...shell(),
      http.get(`${API}/resumes`, () => HttpResponse.json({ items: [], nextCursor: null })),
      http.post(`${API}/resumes/upload`, async ({ request }) => {
        uploaded = request.headers.get('content-type') || '';
        return HttpResponse.json({ jobId: 'j1', resumeId: 'r5' }, { status: 202 });
      })
    );
    const user = userEvent.setup();
    const { container } = renderApp('/app/resumes');
    await screen.findByText('No resumes yet');
    const input = /** @type {HTMLInputElement} */ (container.querySelector('input[type="file"]'));
    await user.upload(input, new File(['%PDF-1.4'], 'cv.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText(/parsing now/i)).toBeInTheDocument();
    expect(uploaded).toMatch(/^multipart\/form-data/);
  });

  it('opens the file picker from the keyboard on the drop zone', async () => {
    server.use(
      ...shell(),
      http.get(`${API}/resumes`, () => HttpResponse.json({ items: [], nextCursor: null }))
    );
    const user = userEvent.setup();
    const { container } = renderApp('/app/resumes');
    await screen.findByText('No resumes yet');
    const input = /** @type {HTMLInputElement} */ (container.querySelector('input[type="file"]'));
    let clicked = 0;
    input.addEventListener('click', () => clicked++);
    const zone = screen.getByRole('button', { name: /drop your resume here/i });
    zone.focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(clicked).toBe(2);
  });
});

describe('resume detail', () => {
  const detail = () => [...shell(), http.get(`${API}/resumes/r1`, () => HttpResponse.json(RESUME))];

  it('shows the parsed resume', async () => {
    server.use(...detail());
    renderApp('/app/resumes/r1');
    expect(
      await screen.findByRole('heading', { name: 'Backend engineer resume' })
    ).toBeInTheDocument();
    expect(screen.getByText('Seven years building APIs.')).toBeInTheDocument();
    expect(screen.getByText('Node.js')).toBeInTheDocument();
    expect(screen.getByText(/engineer · acme/i)).toBeInTheDocument();
  });

  it('runs the AI review and shows its suggestions once the job is done', async () => {
    server.use(
      ...detail(),
      http.post(`${API}/resumes/r1/review`, () =>
        HttpResponse.json({ jobId: 'job-review' }, { status: 202 })
      ),
      http.get(`${API}/ai-jobs/job-review`, () =>
        HttpResponse.json({
          status: 'done',
          result: {
            suggestions: [{ section: 'Summary', issue: 'Too vague', suggestion: 'Add numbers.' }],
          },
        })
      )
    );
    const user = userEvent.setup();
    renderApp('/app/resumes/r1');
    await user.click(await screen.findByRole('button', { name: 'AI Review' }));
    await user.click(screen.getByRole('button', { name: 'Run AI review' }));
    expect(await screen.findByText('Too vague')).toBeInTheDocument();
    expect(screen.getByText('Add numbers.')).toBeInTheDocument();
  });

  it('calculates the ATS score and lists the missing keywords', async () => {
    server.use(
      ...detail(),
      http.post(`${API}/resumes/r1/ats-score`, () =>
        HttpResponse.json({
          score: 72,
          breakdown: [{ label: 'Keywords', value: 60 }],
          missingKeywords: ['Kubernetes'],
        })
      )
    );
    const user = userEvent.setup();
    renderApp('/app/resumes/r1');
    await user.click(await screen.findByRole('button', { name: 'ATS Score' }));
    await user.click(screen.getByRole('button', { name: 'Calculate ATS score' }));
    expect(await screen.findByText('Kubernetes')).toBeInTheDocument();
    expect(screen.getByText('72')).toBeInTheDocument();
  });

  it('deletes after a confirmation and returns to the list', async () => {
    let deleted = false;
    server.use(
      ...detail(),
      http.delete(`${API}/resumes/r1`, () => {
        deleted = true;
        return HttpResponse.json({ ok: true });
      }),
      http.get(`${API}/resumes`, () => HttpResponse.json({ items: [], nextCursor: null }))
    );
    const user = userEvent.setup();
    renderApp('/app/resumes/r1');
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('group', { name: 'Confirm delete' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));
    expect(await screen.findByText('No resumes yet')).toBeInTheDocument();
    expect(deleted).toBe(true);
  });

  it('keeps the resume and says why when the delete fails', async () => {
    server.use(
      ...detail(),
      http.delete(`${API}/resumes/r1`, () => apiError('Resume is in use', 409, 'CONFLICT'))
    );
    const user = userEvent.setup();
    renderApp('/app/resumes/r1');
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));
    expect(await screen.findByText('Resume is in use')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Backend engineer resume' })).toBeInTheDocument();
  });

  it('shows an error for a resume that does not exist', async () => {
    server.use(
      ...shell(),
      http.get(`${API}/resumes/nope`, () => apiError('Not found', 404, 'NOT_FOUND'))
    );
    renderApp('/app/resumes/nope');
    expect(await screen.findByRole('button', { name: /try again|retry/i })).toBeInTheDocument();
  });
});

describe('resume builder', () => {
  it('builds a resume with an experience and an education entry and opens it', async () => {
    let body = /** @type {any} */ (null);
    server.use(
      ...shell(),
      http.post(`${API}/resumes`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ...RESUME, id: 'r7', title: body.title });
      }),
      http.get(`${API}/resumes/r7`, () =>
        HttpResponse.json({ ...RESUME, id: 'r7', title: 'My new resume' })
      )
    );
    const user = userEvent.setup();
    renderApp('/app/resumes/new');
    await user.type(await screen.findByLabelText('Resume name'), 'My new resume');
    await user.type(screen.getByLabelText('Skills (comma separated)'), 'Go, SQL');
    const adds = screen.getAllByRole('button', { name: /add/i });
    await user.click(adds[0]);
    await user.type(screen.getByLabelText('Title'), 'Developer');
    await user.type(screen.getByLabelText('Company'), 'Globex');
    await user.type(screen.getByLabelText('Start date'), '2021-03');
    await user.click(screen.getAllByRole('button', { name: /add/i })[1]);
    await user.type(screen.getByLabelText('School'), 'Tech Institute');
    await user.type(screen.getByLabelText('Degree'), 'MSc');
    await user.click(screen.getByRole('button', { name: 'Save resume' }));
    expect(await screen.findByRole('heading', { name: 'My new resume' })).toBeInTheDocument();
    expect(body.skills).toEqual(['Go', 'SQL']);
    expect(body.experience[0].company).toBe('Globex');
    expect(body.education[0].school).toBe('Tech Institute');
  });

  it('does not send a resume without a name', async () => {
    server.use(...shell());
    const user = userEvent.setup();
    renderApp('/app/resumes/new');
    await user.click(await screen.findByRole('button', { name: 'Save resume' }));
    expect(await screen.findByText('Give this resume a name')).toBeInTheDocument();
  });

  it('edits an existing resume, filling the form from it, and removes entries', async () => {
    let body = /** @type {any} */ (null);
    server.use(
      ...shell(),
      http.get(`${API}/resumes/r1`, () =>
        HttpResponse.json(body ? { ...RESUME, title: body.title } : RESUME)
      ),
      http.patch(`${API}/resumes/r1`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ...RESUME, title: body.title });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/resumes/r1/edit');
    const name = await screen.findByLabelText('Resume name');
    await waitFor(() => expect(name).toHaveValue('Backend engineer resume'));
    expect(screen.getByLabelText('Skills (comma separated)')).toHaveValue('Node.js, MongoDB');
    for (const remove of screen.getAllByRole('button', { name: /remove/i }))
      await user.click(remove);
    await user.clear(name);
    await user.type(name, 'Renamed');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('heading', { name: 'Renamed' })).toBeInTheDocument();
    expect(body.experience).toEqual([]);
  });

  it('shows the server message when saving fails', async () => {
    server.use(
      ...shell(),
      http.post(`${API}/resumes`, () => apiError('Title already used', 409, 'CONFLICT'))
    );
    const user = userEvent.setup();
    renderApp('/app/resumes/new');
    await user.type(await screen.findByLabelText('Resume name'), 'Dup');
    await user.click(screen.getByRole('button', { name: 'Save resume' }));
    expect(await screen.findByText('Title already used')).toBeInTheDocument();
  });
});
