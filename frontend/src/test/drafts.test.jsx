import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, anonymous, LISTEN, USERS } from './msw';
import { renderApp } from './harness';

// P2-06, P2-07, P2-11: text typed into a form is not lost to a reload, a removed membership or an ended session; it is kept for that
// person only and removed when they sign out; leaving the page with unsaved text asks first.
beforeAll(async () => {
  server.listen(LISTEN);
  // The first test of this file used to pay for loading and transforming the lazy pages it renders (a few seconds on a busy machine, and it
  // timed out in a full parallel run while passing alone). The loading is now done here, before any test starts the clock.
  await Promise.all([
    import('../app/DashboardLayout'),
    import('../app/pages/hiring'),
    import('../features/auth/LoginPage'),
    import('../features/dashboard/Dashboard'),
  ]);
});
afterEach(() => {
  server.resetHandlers();
  sessionStorage.clear();
});
afterAll(() => server.close());

const shell = (/** @type {any[]} */ extra = []) => [
  ...signedIn('recruiter'),
  http.get(`${API}/notifications/unread-count`, () => HttpResponse.json({ count: 0 })),
  ...extra,
];
const draftKeys = () => Object.keys(localStorage).filter((k) => k.startsWith('draft:'));

describe('the new-job form keeps its text', () => {
  it('after a reload the typed text is back, and it says so', async () => {
    server.use(...shell());
    const user = userEvent.setup();
    const first = renderApp('/app/jobs/new');
    await user.type(await screen.findByLabelText('Job title'), 'Data Engineer');
    await user.type(screen.getByLabelText('Description'), 'Build pipelines and keep them running.');
    first.unmount();

    renderApp('/app/jobs/new', { keepStorage: true });
    expect(await screen.findByDisplayValue('Data Engineer')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Build pipelines and keep them running.')).toBeInTheDocument();
    expect(screen.getByText(/restored what you had typed/i)).toBeInTheDocument();
  });

  it('is cleared once the job is saved', async () => {
    server.use(
      ...shell([
        http.post(`${API}/jobs`, () =>
          HttpResponse.json(
            { id: 'j9', title: 'Data Engineer', status: 'draft', description: 'x'.repeat(40) },
            { status: 201 }
          )
        ),
        http.get(`${API}/jobs/j9`, () =>
          HttpResponse.json({
            id: 'j9',
            title: 'Data Engineer',
            status: 'draft',
            description: 'x'.repeat(40),
          })
        ),
      ])
    );
    const user = userEvent.setup();
    renderApp('/app/jobs/new');
    await user.type(await screen.findByLabelText('Job title'), 'Data Engineer');
    await user.type(screen.getByLabelText('Description'), 'Build pipelines and keep them running.');
    expect(draftKeys()).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: /save as draft/i }));
    await waitFor(() => expect(draftKeys()).toHaveLength(0));
  });

  it('is not shown to the next person on the same computer', async () => {
    server.use(...shell());
    const user = userEvent.setup();
    const first = renderApp('/app/jobs/new');
    await user.type(await screen.findByLabelText('Job title'), 'Secret Reorg Lead');
    first.unmount();

    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json({ ...USERS.recruiter, id: 'u77' }))
    );
    renderApp('/app/jobs/new', { keepStorage: true });
    expect(await screen.findByLabelText('Job title')).toHaveValue('');
    expect(screen.queryByDisplayValue('Secret Reorg Lead')).not.toBeInTheDocument();
  });

  it('is removed when the person signs out', async () => {
    server.use(
      ...shell([http.post(`${API}/auth/logout`, () => new HttpResponse(null, { status: 204 }))])
    );
    const user = userEvent.setup();
    renderApp('/app/jobs/new');
    await user.type(await screen.findByLabelText('Job title'), 'Data Engineer');
    expect(draftKeys()).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    await user.click(await screen.findByRole('menuitem', { name: /log out/i }));
    await waitFor(() => expect(draftKeys()).toHaveLength(0));
  });
});

describe('leaving a page with unsaved text', () => {
  it('asks before an in-app link is followed, and stays when asked to', async () => {
    server.use(...shell([http.get(`${API}/jobs`, () => HttpResponse.json({ items: [] }))]));
    const user = userEvent.setup();
    renderApp('/app/jobs/new');
    await user.type(await screen.findByLabelText('Job title'), 'Data Engineer');
    await user.click(screen.getAllByRole('link', { name: 'Jobs' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/not saved/i)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Job title')).toHaveValue('Data Engineer');
  });

  it('goes on to the page when asked to leave', async () => {
    server.use(...shell([http.get(`${API}/jobs`, () => HttpResponse.json({ items: [] }))]));
    const user = userEvent.setup();
    renderApp('/app/jobs/new');
    await user.type(await screen.findByLabelText('Job title'), 'Data Engineer');
    await user.click(screen.getAllByRole('link', { name: 'Jobs' })[0]);
    await user.click(await screen.findByRole('button', { name: 'Leave without saving' }));
    await waitFor(() => expect(screen.queryByLabelText('Job title')).not.toBeInTheDocument());
  });

  it('does not ask when nothing was typed', async () => {
    server.use(...shell([http.get(`${API}/jobs`, () => HttpResponse.json({ items: [] }))]));
    const user = userEvent.setup();
    renderApp('/app/jobs/new');
    await screen.findByLabelText('Job title');
    await user.click(screen.getAllByRole('link', { name: 'Jobs' })[0]);
    await waitFor(() => expect(screen.queryByLabelText('Job title')).not.toBeInTheDocument());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks the browser before a reload or closing the tab, only while there is unsaved text', async () => {
    server.use(...shell());
    const user = userEvent.setup();
    renderApp('/app/jobs/new');
    await screen.findByLabelText('Job title');
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    await user.type(screen.getByLabelText('Job title'), 'x');
    const dirty = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
    fireEvent.click(document.body);
  });
});

describe('an ended session', () => {
  it('is explained on the login page, and says the typed text was kept', async () => {
    server.use(...anonymous());
    sessionStorage.setItem('signedOut', 'expired');
    renderApp('/login');
    expect(await screen.findByText(/your session ended/i)).toBeInTheDocument();
    expect(screen.getByText(/typed.*kept/i)).toBeInTheDocument();
  });
});
