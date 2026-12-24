import { http, HttpResponse, API } from './msw';

// The pages of the app, by the role that can open them, and a fake API that answers anything with an empty list. Shared by the tests
// that open every page (the request contract, accessible names).
export const ID = '64b0000000000000000000a1';
export const EMPTY_LIST = { items: [], nextCursor: null };
/** Any call nobody described gets an empty answer, so a page can finish loading and send whatever else it sends. */
export const anything = () => [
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
export const WALK = [
  ['seeker', COMMON],
  ['recruiter', [...COMMON, ...RECRUITER]],
  ['org_admin', [...COMMON, ...RECRUITER, ...ADMIN]],
];
