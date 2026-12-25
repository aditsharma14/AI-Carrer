import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';

// The Back button, with unsaved text in the form, asks before the page is left (it is not a link, so the click guard never sees it).
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('pressing Back with unsaved text', () => {
  it('asks first, and "Keep editing" stays on the form with the text', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/notifications/unread-count`, () => HttpResponse.json({ count: 0 }))
    );
    const user = userEvent.setup();
    const view = renderApp('/app/jobs/new');
    await user.type(await screen.findByLabelText('Job title'), 'Data Engineer');

    window.history.back();
    expect(await screen.findByRole('dialog', { name: 'Leave this page?' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByLabelText('Job title')).toHaveValue('Data Engineer');

    // and it asks again the next time
    window.history.back();
    expect(await screen.findByRole('dialog', { name: 'Leave this page?' })).toBeVisible();
    view.unmount();
  });

  it('does not ask when nothing was typed', async () => {
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/notifications/unread-count`, () => HttpResponse.json({ count: 0 }))
    );
    const view = renderApp('/app/jobs/new');
    await screen.findByLabelText('Job title');
    window.history.back();
    await new Promise((r) => setTimeout(r, 150));
    expect(screen.queryByRole('dialog', { name: 'Leave this page?' })).toBeNull();
    view.unmount();
  });
});
