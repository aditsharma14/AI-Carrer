import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';

// The real axios client talks to this fake API over (simulated) HTTP: tests exercise the actual request code, interceptors and
// hooks, not a hand-written mock of them. A request nobody described fails the test (onUnhandledRequest: 'error').
export const API = `${window.location.origin}/api/v1`;
export const server = setupServer();
export { http, HttpResponse };

export const USERS = {
  seeker: { id: 'u1', name: 'Sam Seeker', email: 'sam@example.test', emailVerified: true },
  recruiter: { id: 'u2', name: 'Rae Recruiter', email: 'rae@example.test', emailVerified: true },
};

/** Handlers for a signed-in session: refresh, me, memberships. @param {'seeker' | 'recruiter' | 'org_admin'} role */
export function signedIn(role) {
  const user = role === 'seeker' ? USERS.seeker : USERS.recruiter;
  return [
    http.post(`${API}/auth/refresh`, () => HttpResponse.json({ accessToken: 'test-token' })),
    http.get(`${API}/auth/me`, () => HttpResponse.json(user)),
    http.get(`${API}/organizations/my-memberships`, () =>
      HttpResponse.json([{ orgId: 'o1', orgName: 'Acme', role }])
    ),
  ];
}

/** Handlers for a visitor with no session. */
export const anonymous = () => [
  http.post(`${API}/auth/refresh`, () =>
    HttpResponse.json(
      { error: { code: 'UNAUTHENTICATED', message: 'No session' } },
      { status: 401 }
    )
  ),
];

/** @param {string} message @param {number} [status] */
export const apiError = (message, status = 400, code = 'BAD_REQUEST') =>
  HttpResponse.json({ code, message }, { status });

/** The three lifecycle calls every integration test file makes (written out there, with its own vitest imports): server.listen({ onUnhandledRequest: 'error' }) before all, server.resetHandlers() after each, server.close() after all. */
export const LISTEN = /** @type {any} */ ({ onUnhandledRequest: 'error' });
