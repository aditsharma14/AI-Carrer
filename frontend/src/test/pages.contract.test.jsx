import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { server, http, HttpResponse, API, signedIn, LISTEN } from './msw';
import { renderApp } from './harness';
import { violations } from './contract';

// The request contract, page by page (P2-01). Every page of the app is opened as the roles that can see it, and everything it asks the
// API for on arrival is checked against the API's real validators (docs/openapi.json, generated from them). The check itself runs after
// every test in the project (setup.js); this file makes sure each page is actually opened and each filter is actually used, so a page
// cannot send an empty `status=` again and be accepted by a fake API that accepts anything.
beforeAll(() => server.listen(LISTEN));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const ID = '64b0000000000000000000a1';
const EMPTY_LIST = { items: [], nextCursor: null };
/** Any call nobody described gets an empty answer, so a page can finish loading and send whatever else it sends. */
const anything = () => [
  // The few lists the API answers as a bare array.
  http.get(`${API}/organizations/members`, () => HttpResponse.json([])),
  http.get(`${API}/*`, () => HttpResponse.json(EMPTY_LIST)),
  http.post(`${API}/*`, () => HttpResponse.json({})),
];

const COMMON = [
  'dashboard',
  'resumes',
  'coach',
  'job-matching',
  'skill-gap',
  'career-roadmap',
  'learning',
  'interview/mock',
  'applications',
  'invitations',
  'settings/profile',
  'settings/account',
];
const RECRUITER = [
  'jobs',
  'jobs/new',
  `jobs/${ID}`,
  `jobs/${ID}/edit`,
  'candidates',
  'candidate-search',
  'screening',
  'interview-generator',
  'analytics',
];
const ADMIN = ['team', 'settings/organization', 'audit-log', 'feedback'];

/** @type {[string, string[]][]} */
const WALK = [
  ['seeker', COMMON],
  ['recruiter', [...COMMON, ...RECRUITER]],
  ['org_admin', [...COMMON, ...RECRUITER, ...ADMIN]],
];

describe('every page sends only requests the real API accepts', () => {
  for (const [role, routes] of WALK) {
    for (const route of routes) {
      it(`${role} opens /app/${route}`, async () => {
        server.use(...signedIn(/** @type {any} */ (role)), ...anything());
        renderApp(`/app/${route}`);
        // Wait until the page has shown something and its first requests are out.
        await screen.findByRole('main', {}, { timeout: 4000 }).catch(() => null);
        await new Promise((resolve) => setTimeout(resolve, 150));
      });
    }
  }
});

describe('filters', () => {
  it('the jobs list sends no empty status and no empty search, and a chosen status is one the API accepts', async () => {
    const asked = /** @type {URL[]} */ ([]);
    server.use(
      ...signedIn('recruiter'),
      http.get(`${API}/jobs`, ({ request }) => {
        asked.push(new URL(request.url));
        return HttpResponse.json(EMPTY_LIST);
      }),
      ...anything()
    );
    const user = userEvent.setup();
    renderApp('/app/jobs');
    await waitFor(() => expect(asked.length).toBeGreaterThan(0));
    expect(asked[0].searchParams.has('status')).toBe(false);
    expect(asked[0].searchParams.has('search')).toBe(false);
    const status = await screen.findByRole('combobox');
    await user.selectOptions(status, 'open');
    await waitFor(() =>
      expect(asked.some((u) => u.searchParams.get('status') === 'open')).toBe(true)
    );
    for (const url of asked) expect(violations('GET', url.href, null)).toEqual([]);
  });

  it('the job matches page sends no empty search', async () => {
    const asked = /** @type {URL[]} */ ([]);
    server.use(
      ...signedIn('seeker'),
      http.get(`${API}/jobs/matches`, ({ request }) => {
        asked.push(new URL(request.url));
        return HttpResponse.json(EMPTY_LIST);
      }),
      ...anything()
    );
    renderApp('/app/job-matching');
    await waitFor(() => expect(asked.length).toBeGreaterThan(0));
    expect(asked[0].searchParams.has('search')).toBe(false);
  });
});

describe('the contract check itself', () => {
  it('refuses what the real validators refuse', () => {
    expect(violations('GET', `${API}/jobs?status=`, null)).toHaveLength(1);
    expect(violations('GET', `${API}/jobs?status=open`, null)).toEqual([]);
    expect(violations('GET', `${API}/jobs?status=archived`, null)).toHaveLength(1);
    expect(violations('GET', `${API}/candidates/search`, null)).toHaveLength(1); // q is required
    expect(violations('GET', `${API}/nothing-here`, null)).toHaveLength(1);
    expect(
      violations('POST', `${API}/auth/verify-email`, JSON.stringify({ token: 'x' }))
    ).toHaveLength(1);
  });
});
