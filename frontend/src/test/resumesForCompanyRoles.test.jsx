import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen } from '@testing-library/react';
import { server, http, HttpResponse, API, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';

// A recruiter, hiring manager or interviewer has no résumé: the API answers 403 for it, so the page must not open (it showed an error).
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('the résumé pages', () => {
  for (const role of ['recruiter', 'hiring_manager', 'interviewer']) {
    it(`do not open for a ${role}: they land on the dashboard, and no résumé is requested`, async () => {
      let asked = 0;
      server.use(
        ...signedIn(/** @type {any} */ (role)),
        http.get(`${API}/notifications/unread-count`, () => HttpResponse.json({ count: 0 })),
        http.get(`${API}/resumes`, () => {
          asked += 1;
          return HttpResponse.json({ code: 'FORBIDDEN', message: 'no' }, { status: 403 });
        })
      );
      const view = renderApp('/app/resumes');
      expect(await screen.findByText(/welcome back/i)).toBeInTheDocument();
      expect(asked).toBe(0);
      view.unmount();
    });
  }
});
