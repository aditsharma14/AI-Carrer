import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';

// The bell (ADR 0039): it shows how many notifications are unread, lists the person's own, and marks them read.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const NOTES = [
  {
    id: 'n1',
    type: 'application_status',
    message: 'Your application to Backend engineer is now Screening.',
    link: '/app/applications',
    read: false,
    createdAt: '2026-12-22T10:00:00Z',
  },
  {
    id: 'n2',
    type: 'application_status',
    message: 'Your application to Data analyst is now Rejected.',
    link: '/app/applications',
    read: true,
    createdAt: '2026-12-21T10:00:00Z',
  },
];

/** @param {{ onRead?: (id: string) => void, onReadAll?: () => void }} [handlers] */
function stub({ onRead = () => {}, onReadAll = () => {} } = {}) {
  const state = { read: new Set(/** @type {string[]} */ ([])), all: false };
  server.use(
    ...signedIn('seeker'),
    http.get(`${API}/applications`, () => HttpResponse.json({ items: [] })),
    http.get(`${API}/notifications/unread-count`, () =>
      HttpResponse.json({ count: state.all ? 0 : state.read.has('n1') ? 0 : 1 })
    ),
    http.get(`${API}/notifications`, () =>
      HttpResponse.json({
        items: NOTES.map((n) => ({ ...n, read: n.read || state.all || state.read.has(n.id) })),
      })
    ),
    http.post(`${API}/notifications/:id/read`, ({ params }) => {
      state.read.add(String(params.id));
      onRead(String(params.id));
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(`${API}/notifications/read-all`, () => {
      state.all = true;
      onReadAll();
      return new HttpResponse(null, { status: 204 });
    })
  );
}

describe('the notification bell', () => {
  it('shows the unread count on the bell and lists my notifications when opened', async () => {
    stub();
    const user = userEvent.setup();
    renderApp('/app/applications');
    const bell = await screen.findByRole('button', { name: 'Notifications, 1 unread' });
    await user.click(bell);
    const menu = await screen.findByRole('menu');
    expect(
      within(menu).getByText('Your application to Backend engineer is now Screening.')
    ).toBeInTheDocument();
    expect(
      within(menu).getByText('Your application to Data analyst is now Rejected.')
    ).toBeInTheDocument();
  });

  it('marks one read when it is opened and takes me to its page', async () => {
    const reads = /** @type {string[]} */ ([]);
    stub({ onRead: (/** @type {string} */ id) => void reads.push(id) });
    const user = userEvent.setup();
    renderApp('/app/dashboard');
    await user.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    await user.click(
      await screen.findByText('Your application to Backend engineer is now Screening.')
    );
    await waitFor(() => expect(reads).toEqual(['n1']));
    expect(await screen.findByRole('heading', { name: 'My applications' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument();
  });

  it('marks everything read in one step', async () => {
    let all = 0;
    stub({ onReadAll: () => void (all += 1) });
    const user = userEvent.setup();
    renderApp('/app/applications');
    await user.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Mark all as read' }));
    await waitFor(() => expect(all).toBe(1));
    expect(await screen.findByRole('button', { name: 'Notifications' })).toBeInTheDocument();
  });

  it('says so when there is nothing', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/applications`, () => HttpResponse.json({ items: [] })),
      http.get(`${API}/notifications/unread-count`, () => HttpResponse.json({ count: 0 })),
      http.get(`${API}/notifications`, () => HttpResponse.json({ items: [] }))
    );
    const user = userEvent.setup();
    renderApp('/app/applications');
    await user.click(await screen.findByRole('button', { name: 'Notifications' }));
    expect(await screen.findByText('Nothing new')).toBeInTheDocument();
  });
});
