import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';

// My applications (ADR 0038): a seeker sees their own applications with status and history and can withdraw one after confirming.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const APPLICATION = {
  id: 'a1',
  jobId: 'j1',
  jobTitle: 'Backend Engineer',
  location: 'Remote',
  jobStatus: 'open',
  status: 'screening',
  canWithdraw: true,
  appliedAt: '2026-12-20T10:00:00Z',
  statusHistory: [
    { from: null, to: 'applied', at: '2026-12-20T10:00:00Z' },
    { from: 'applied', to: 'screening', at: '2026-12-21T10:00:00Z' },
  ],
};
const HIRED = {
  ...APPLICATION,
  id: 'a2',
  jobId: 'j2',
  jobTitle: 'Data Analyst',
  status: 'hired',
  canWithdraw: false,
  statusHistory: [{ from: null, to: 'applied', at: '2026-12-01T10:00:00Z' }],
};

describe('my applications', () => {
  it('lists my applications with their status and history', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/applications`, () => HttpResponse.json({ items: [APPLICATION, HIRED] }))
    );
    renderApp('/app/applications');
    expect(await screen.findByText('Backend Engineer')).toBeInTheDocument();
    expect(screen.getByText('Data Analyst')).toBeInTheDocument();
    expect(screen.getByText('Screening')).toBeInTheDocument();
    expect(screen.getByText('Hired')).toBeInTheDocument();
    const history = within(screen.getByRole('list', { name: 'History of Backend Engineer' }));
    expect(history.getAllByRole('listitem')).toHaveLength(2);
    // Only an application that can still be withdrawn offers it.
    expect(
      screen.getByRole('button', { name: 'Withdraw application to Backend Engineer' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Withdraw application to Data Analyst/ })
    ).toBeNull();
  });

  it('withdraws only after a confirmation, then shows it as withdrawn', async () => {
    let withdrawn = false;
    let posts = 0;
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/applications`, () =>
        HttpResponse.json({
          items: [
            withdrawn ? { ...APPLICATION, status: 'withdrawn', canWithdraw: false } : APPLICATION,
          ],
        })
      ),
      http.post(`${API}/applications/a1/withdraw`, () => {
        posts += 1;
        withdrawn = true;
        return HttpResponse.json({ ...APPLICATION, status: 'withdrawn', canWithdraw: false });
      })
    );
    const user = userEvent.setup();
    renderApp('/app/applications');
    await user.click(
      await screen.findByRole('button', { name: 'Withdraw application to Backend Engineer' })
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Keep application' }));
    expect(posts).toBe(0);

    await user.click(
      screen.getByRole('button', { name: 'Withdraw application to Backend Engineer' })
    );
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Withdraw application',
      })
    );
    await waitFor(() => expect(posts).toBe(1));
    expect(await screen.findByText('Withdrawn')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Withdraw application to Backend Engineer' })
    ).toBeNull();
  });

  it('says so when there are none, and the nav links to the page', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/applications`, () => HttpResponse.json({ items: [] }))
    );
    renderApp('/app/applications');
    expect(await screen.findByText('No applications yet')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /My applications/ }).length).toBeGreaterThan(0);
  });
});
