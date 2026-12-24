import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';

// Two people edit one job. The form sends only what the person changed, together with the revision it was filled from (contentRev). When the
// server answers 409 STALE_EDIT with the job as it is now, the form keeps what was typed, shows what is different, and makes the person
// choose for every field both of them changed; there is no one-click overwrite.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const JOB = {
  id: 'j1',
  title: 'Platform Engineer',
  location: 'Berlin',
  employmentType: 'contract',
  status: 'open',
  applicantCount: 2,
  contentRev: 3,
  createdAt: '2026-12-01T10:00:00Z',
  description: 'Run our clusters and keep them healthy for everyone.',
};
const shell = (/** @type {any[]} */ extra = []) => [...signedIn('recruiter'), ...extra];
const stale = (/** @type {any} */ current) =>
  HttpResponse.json(
    {
      code: 'STALE_EDIT',
      message: 'This job was changed by someone else after you opened it.',
      details: { current },
    },
    { status: 409 }
  );

/** A fake server that holds the job and records every PATCH. `onPatch` may answer instead of saving. */
function jobServer(
  /** @type {{ job?: any, onPatch?: (body: any, n: number) => any }} */ { job = JOB, onPatch } = {}
) {
  const state = { job: { ...job }, patches: /** @type {any[]} */ ([]) };
  server.use(
    ...shell([
      http.get(`${API}/jobs/j1`, () => HttpResponse.json(state.job)),
      http.patch(`${API}/jobs/j1`, async ({ request }) => {
        const body = /** @type {any} */ (await request.json());
        state.patches.push(body);
        const answer = onPatch?.(body, state.patches.length);
        if (answer) return answer;
        const { contentRev, ...fields } = body;
        state.job = { ...state.job, ...fields, contentRev: contentRev + 1 };
        return HttpResponse.json(state.job);
      }),
    ])
  );
  return state;
}
async function openForm() {
  renderApp('/app/jobs/j1/edit');
  const title = await screen.findByLabelText('Job title');
  await waitFor(() => expect(title).toHaveValue('Platform Engineer'));
  return title;
}

describe('the edit form sends only what changed, with the revision it read', () => {
  it('a changed location is sent alone, with contentRev, and nothing else', async () => {
    const state = jobServer();
    const user = userEvent.setup();
    await openForm();
    await user.clear(screen.getByLabelText('Location'));
    await user.type(screen.getByLabelText('Location'), 'Remote');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByRole('heading', { name: 'Platform Engineer' });
    expect(state.patches).toEqual([{ location: 'Remote', contentRev: 3 }]);
  });

  it('a job from a server that sends no revision is saved with revision 0', async () => {
    const withoutRev = /** @type {any} */ ({ ...JOB });
    delete withoutRev.contentRev;
    const state = jobServer({ job: withoutRev, onPatch: () => undefined });
    const user = userEvent.setup();
    await openForm();
    await user.type(screen.getByLabelText('Location'), ' office');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(state.patches).toHaveLength(1));
    expect(state.patches[0].contentRev).toBe(0);
  });

  it('with nothing changed no request is sent and the person goes back to the job', async () => {
    const state = jobServer();
    const user = userEvent.setup();
    await openForm();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByRole('heading', { name: 'Platform Engineer' });
    expect(state.patches).toEqual([]);
  });

  it('a double click on Save sends one request', async () => {
    const state = jobServer();
    const user = userEvent.setup();
    await openForm();
    await user.type(screen.getByLabelText('Location'), '!');
    await user.dblClick(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByRole('heading', { name: 'Platform Engineer' });
    expect(state.patches).toHaveLength(1);
  });
});

describe('when someone else changed the job first (409 STALE_EDIT)', () => {
  // The other person changed the title AND the location while this person changed the title and the description.
  const THEIRS = { ...JOB, title: 'Staff Platform Engineer', location: 'Munich', contentRev: 4 };

  async function typeMine(/** @type {any} */ user) {
    const title = screen.getByLabelText('Job title');
    await user.clear(title);
    await user.type(title, 'Principal Platform Engineer');
    const description = screen.getByLabelText('Description');
    await user.clear(description);
    await user.type(description, 'Own the platform, its budget and the people who run it.');
  }

  it('keeps what was typed, shows both versions of the field both people changed, and does not save yet', async () => {
    const state = jobServer({ onPatch: (_b, n) => (n === 1 ? stale(THEIRS) : undefined) });
    const user = userEvent.setup();
    await openForm();
    await typeMine(user);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const panel = await screen.findByRole('region', { name: /changed by someone else/i });
    const title = within(panel).getByRole('group', { name: 'Job title' });
    expect(within(title).getByText('Principal Platform Engineer')).toBeInTheDocument(); // mine
    expect(within(title).getByText('Staff Platform Engineer')).toBeInTheDocument(); // theirs
    // the field only they changed is not a question: it is taken
    expect(within(panel).queryByRole('group', { name: 'Location' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Location')).toHaveValue('Munich');
    // the field only I changed is not a question either: it is kept
    expect(within(panel).queryByRole('group', { name: 'Description' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Description')).toHaveValue(
      'Own the platform, its budget and the people who run it.'
    );
    expect(screen.getByLabelText('Job title')).toHaveValue('Principal Platform Engineer');
    expect(state.patches).toHaveLength(1);
  });

  it('Save stays disabled until every contested field has an answer; "keep mine" then saves with the NEW revision and only what differs from the new version', async () => {
    const state = jobServer({ onPatch: (_b, n) => (n === 1 ? stale(THEIRS) : undefined) });
    state.job = THEIRS; // the server now holds their version
    const user = userEvent.setup();
    // the form was opened on the old version
    server.use(http.get(`${API}/jobs/j1`, () => HttpResponse.json(JOB), { once: true }));
    await openForm();
    await typeMine(user);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const panel = await screen.findByRole('region', { name: /changed by someone else/i });
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();

    await user.click(within(panel).getByRole('radio', { name: /keep mine/i }));
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByRole('heading', { name: 'Principal Platform Engineer' });

    expect(state.patches).toHaveLength(2);
    expect(state.patches[1]).toEqual({
      title: 'Principal Platform Engineer',
      description: 'Own the platform, its budget and the people who run it.',
      contentRev: 4,
    });
  });

  it('"use theirs" puts their text in the form, and with nothing of mine left to save no request is sent', async () => {
    const state = jobServer({
      onPatch: (_b, n) =>
        n === 1
          ? stale({
              ...THEIRS,
              description: 'Own the platform, its budget and the people who run it.',
            })
          : undefined,
    });
    const user = userEvent.setup();
    await openForm();
    await typeMine(user);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const panel = await screen.findByRole('region', { name: /changed by someone else/i });
    await user.click(within(panel).getByRole('radio', { name: /use theirs/i }));
    expect(screen.getByLabelText('Job title')).toHaveValue('Staff Platform Engineer');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByRole('heading', { name: 'Platform Engineer' });
    expect(state.patches).toHaveLength(1); // only the first, refused, one
  });

  it("a third person's edit during the choice is caught the same way: the panel comes back with the newest version", async () => {
    const third = { ...THEIRS, title: 'Third title', contentRev: 5 };
    const state = jobServer({
      onPatch: (_b, n) => (n === 1 ? stale(THEIRS) : n === 2 ? stale(third) : undefined),
    });
    const user = userEvent.setup();
    await openForm();
    await typeMine(user);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    let panel = await screen.findByRole('region', { name: /changed by someone else/i });
    await user.click(within(panel).getByRole('radio', { name: /keep mine/i }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(state.patches).toHaveLength(2));
    expect(state.patches[1].contentRev).toBe(4);
    panel = await screen.findByRole('region', { name: /changed by someone else/i });
    expect(within(panel).getByText('Third title')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled(); // a new question, not answered yet
    expect(screen.getByLabelText('Job title')).toHaveValue('Principal Platform Engineer');
  });

  it('the choice can be made with the keyboard alone', async () => {
    const state = jobServer({ onPatch: (_b, n) => (n === 1 ? stale(THEIRS) : undefined) });
    const user = userEvent.setup();
    await openForm();
    await typeMine(user);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const panel = await screen.findByRole('region', { name: /changed by someone else/i });
    expect(panel).toHaveFocus(); // moved there, so a screen reader reads it and a keyboard user is already inside
    await user.tab();
    await user.keyboard(' '); // first radio (keep mine)
    expect(within(panel).getByRole('radio', { name: /keep mine/i })).toBeChecked();
    expect(state.patches).toHaveLength(1);
  });

  it('typed text is not replaced when the job is read again while the form is dirty', async () => {
    jobServer();
    const user = userEvent.setup();
    await openForm();
    const title = screen.getByLabelText('Job title');
    await user.clear(title);
    await user.type(title, 'Half-typed');
    // the server now answers differently; a refetch (e.g. the job page revalidating) must not wipe the form
    server.use(
      http.get(`${API}/jobs/j1`, () =>
        HttpResponse.json({ ...JOB, title: 'Changed elsewhere', contentRev: 4 })
      )
    );
    window.dispatchEvent(new Event('online'));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByLabelText('Job title')).toHaveValue('Half-typed');
  });
});
