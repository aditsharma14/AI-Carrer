import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';

// On a phone the floating Feedback button is not drawn (it sat on top of the page); the account menu opens the same dialog.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('feedback on a phone', () => {
  it('the account menu has "Send feedback", which opens the feedback dialog', async () => {
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/notifications/unread-count`, () => HttpResponse.json({ count: 0 }))
    );
    const user = userEvent.setup();
    const view = renderApp('/app/dashboard');
    await user.click(await screen.findByRole('button', { name: 'Account menu' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Send feedback' }));
    expect(await screen.findByRole('dialog', { name: 'Send feedback' })).toBeVisible();
    view.unmount();
  });
});
