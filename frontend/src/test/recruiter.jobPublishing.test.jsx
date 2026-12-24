import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';

// TD-46: a recruiter saves a draft or publishes from the form, edits a job (and can clear optional fields), and publishes, closes and
// reopens it from the job page. Closing asks first, because it stops new applications.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const JOB = {
  id: 'j1',
  title: 'Platform Engineer',
  location: 'Berlin',
  employmentType: 'contract',
  status: 'draft',
  applicantCount: 2,
  createdBy: 'u2', // the signed-in recruiter made it: Edit, Publish and Close are theirs to use
  createdAt: '2026-12-01T10:00:00Z',
  description: 'Run our clusters and keep them healthy for everyone.',
};
const shell = (/** @type {any[]} */ extra = []) => [...signedIn('recruiter'), ...extra];
const DESCRIPTION = 'Build pipelines and keep them running. Python and SQL required.';

describe('the job form', () => {
  const createHandlers = (/** @type {any[]} */ bodies) =>
    shell([
      http.post(`${API}/jobs`, async ({ request }) => {
        const body = /** @type {any} */ (await request.json());
        bodies.push(body);
        return HttpResponse.json(
          { ...JOB, id: 'j9', title: body.title, status: body.status },
          { status: 201 }
        );
      }),
      http.get(`${API}/jobs/j9`, () =>
        HttpResponse.json({ ...JOB, id: 'j9', title: 'Data Engineer' })
      ),
    ]);
  const fill = async (/** @type {any} */ user) => {
    await user.type(await screen.findByLabelText('Job title'), 'Data Engineer');
    await user.type(screen.getByLabelText('Description'), DESCRIPTION);
  };

  it('Save as draft sends status draft', async () => {
    const bodies = /** @type {any[]} */ ([]);
    server.use(...createHandlers(bodies));
    const user = userEvent.setup();
    renderApp('/app/jobs/new');
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Save as draft' }));
    await screen.findByRole('heading', { name: 'Data Engineer' });
    expect(bodies.map((b) => b.status)).toEqual(['draft']);
  });

  it('Publish sends status open', async () => {
    const bodies = /** @type {any[]} */ ([]);
    server.use(...createHandlers(bodies));
    const user = userEvent.setup();
    renderApp('/app/jobs/new');
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    await screen.findByRole('heading', { name: 'Data Engineer' });
    expect(bodies.map((b) => b.status)).toEqual(['open']);
  });

  it('an edit opens with the saved values, can clear the location, and does not change the status', async () => {
    let patch = /** @type {any} */ (null);
    server.use(
      ...shell([
        http.get(`${API}/jobs/j1`, () => HttpResponse.json({ ...JOB, status: 'open' })),
        http.patch(`${API}/jobs/j1`, async ({ request }) => {
          patch = await request.json();
          return HttpResponse.json({ ...JOB, ...patch, status: 'open' });
        }),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/jobs/j1/edit');
    const title = await screen.findByLabelText('Job title');
    await waitFor(() => expect(title).toHaveValue('Platform Engineer'));
    expect(screen.getByLabelText('Location')).toHaveValue('Berlin');
    expect(screen.getByLabelText('Description')).toHaveValue(JOB.description);
    await user.clear(screen.getByLabelText('Location'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByRole('heading', { name: 'Platform Engineer' });
    expect(patch).toEqual({ location: '', contentRev: 0 }); // only what changed, and the revision it was read at (this fake job has none)
    expect(patch.status).toBeUndefined();
  });

  it('a save the server could not apply keeps what was typed and says to reload', async () => {
    server.use(
      ...shell([
        http.get(`${API}/jobs/j1`, () => HttpResponse.json({ ...JOB, status: 'open' })),
        http.patch(`${API}/jobs/j1`, () =>
          HttpResponse.json(
            {
              error: {
                code: 'CONFLICT',
                message: 'This job was changed by someone else. Reload and try again.',
              },
            },
            { status: 409 }
          )
        ),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/jobs/j1/edit');
    const title = await screen.findByLabelText('Job title');
    await waitFor(() => expect(title).toHaveValue('Platform Engineer'));
    await user.clear(title);
    await user.type(title, 'Staff Platform Engineer');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/reload/i);
    expect(alert).toHaveTextContent(/not saved/i);
    expect(screen.getByLabelText('Job title')).toHaveValue('Staff Platform Engineer');
    expect(screen.queryByRole('heading', { name: 'Platform Engineer' })).not.toBeInTheDocument();
  });
});

describe('the job page', () => {
  const jobPage = (/** @type {string} */ status, /** @type {{ patches: any[] }} */ seen) =>
    shell([
      http.get(`${API}/jobs/j1`, () =>
        HttpResponse.json({
          ...JOB,
          status: seen.patches.length ? seen.patches.at(-1).status : status,
        })
      ),
      http.patch(`${API}/jobs/j1`, async ({ request }) => {
        const body = /** @type {any} */ (await request.json());
        seen.patches.push(body);
        return HttpResponse.json({ ...JOB, status: body.status });
      }),
    ]);

  it('a draft can be published, and then offers Close job', async () => {
    const seen = { patches: /** @type {any[]} */ ([]) };
    server.use(...jobPage('draft', seen));
    const user = userEvent.setup();
    renderApp('/app/jobs/j1');
    await screen.findByRole('heading', { name: 'Platform Engineer' });
    expect(screen.queryByRole('button', { name: 'Close job' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Edit' })).toHaveAttribute('href', '/app/jobs/j1/edit');
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    expect(await screen.findByRole('button', { name: 'Close job' })).toBeInTheDocument();
    expect(seen.patches).toEqual([{ status: 'open' }]);
  });

  it('closing asks first and says what happens to the applications; cancelling sends nothing', async () => {
    const seen = { patches: /** @type {any[]} */ ([]) };
    server.use(...jobPage('open', seen));
    const user = userEvent.setup();
    renderApp('/app/jobs/j1');
    await user.click(await screen.findByRole('button', { name: 'Close job' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/no new applications/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/existing applications stay/i)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(seen.patches).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Close job' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Close job' })
    );
    expect(await screen.findByRole('button', { name: 'Reopen job' })).toBeInTheDocument();
    expect(seen.patches).toEqual([{ status: 'closed' }]);
  });

  it('a closed job can be reopened', async () => {
    const seen = { patches: /** @type {any[]} */ ([]) };
    server.use(...jobPage('closed', seen));
    const user = userEvent.setup();
    renderApp('/app/jobs/j1');
    await user.click(await screen.findByRole('button', { name: 'Reopen job' }));
    expect(await screen.findByRole('button', { name: 'Close job' })).toBeInTheDocument();
    expect(seen.patches).toEqual([{ status: 'open' }]);
  });
});
