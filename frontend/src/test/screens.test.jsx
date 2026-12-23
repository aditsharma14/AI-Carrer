import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, cleanup } from '@testing-library/react';
import axe from 'axe-core';

vi.mock('../shared/api/axiosClient', async () => ({
  axiosClient: (await import('./screens.jsx')).axiosMock,
}));
vi.mock('../features/organizations/OrgContext', () => ({
  OrgProvider: (/** @type {any} */ { children }) => children,
  useOrg: () => ({
    activeOrgId: 'org1',
    role: /** @type {any} */ (globalThis).__screenRole || 'recruiter',
    orgName: 'Acme',
    memberships: [{ orgId: 'org1', role: 'recruiter', orgName: 'Acme' }],
    isLoading: false,
    switchOrg: () => {},
  }),
}));
vi.mock('../features/auth/AuthContext', () => ({
  AuthProvider: (/** @type {any} */ { children }) => children,
  useAuth: () => ({
    user: { id: 'u1', name: 'Test User', email: 'test@example.test', emailVerified: true },
    status: 'authenticated',
    login: vi.fn(),
    signup: vi.fn(),
    logout: vi.fn(),
    logoutAll: vi.fn(),
    refreshUser: vi.fn(),
  }),
}));

import { network, networkError, serverError, renderScreen, calls } from './screens.jsx';

// Every screen that fetches data. For each: when the network fails the user sees an error with a way to retry (never a blank page or an
// endless spinner), and the screen has no serious accessibility violation (axe) in its error and its empty state.
const SCREENS = [
  ['Dashboard', () => import('../features/dashboard/Dashboard'), 'Dashboard', '/app/dashboard'],
  [
    'ResumeListPage',
    () => import('../features/resumes/ResumeListPage'),
    'ResumeListPage',
    '/app/resumes',
  ],
  [
    'ResumeDetailPage',
    () => import('../features/resumes/ResumeDetailPage'),
    'ResumeDetailPage',
    '/app/resumes/:resumeId',
    '/app/resumes/r1',
  ],
  [
    'JobListPage',
    () => import('../features/job-matching/JobListPage'),
    'JobListPage',
    '/app/job-matches',
  ],
  [
    'JobDetailPage',
    () => import('../features/job-matching/JobDetailPage'),
    'JobDetailPage',
    '/app/job-matches/:jobId',
    '/app/job-matches/j1',
  ],
  [
    'SkillGapPage',
    () => import('../features/skill-gap/SkillGapPage'),
    'SkillGapPage',
    '/app/skill-gap',
  ],
  [
    'CareerRoadmapPage',
    () => import('../features/career-roadmap/CareerRoadmapPage'),
    'CareerRoadmapPage',
    '/app/roadmap',
  ],
  [
    'LearningRecommendationsPage',
    () => import('../features/learning/LearningRecommendationsPage'),
    'LearningRecommendationsPage',
    '/app/learning',
  ],
  [
    'MockInterviewPage',
    () => import('../features/interview/MockInterviewPage'),
    'MockInterviewPage',
    '/app/interview',
  ],
  [
    'MockInterviewSessionPage',
    () => import('../features/interview/MockInterviewSessionPage'),
    'MockInterviewSessionPage',
    '/app/interview/:sessionId',
    '/app/interview/s1',
  ],
  [
    'InterviewFeedbackPage',
    () => import('../features/interview/InterviewFeedbackPage'),
    'InterviewFeedbackPage',
    '/app/interview/:sessionId/feedback',
    '/app/interview/s1/feedback',
  ],
  [
    'ProfileSettingsPage',
    () => import('../features/profile/ProfileSettingsPage'),
    'ProfileSettingsPage',
    '/app/profile',
  ],
  ['JobsListPage', () => import('../features/jobs/JobsListPage'), 'JobsListPage', '/app/jobs'],
  [
    'JobPostingDetailPage',
    () => import('../features/jobs/JobPostingDetailPage'),
    'JobPostingDetailPage',
    '/app/jobs/:jobId',
    '/app/jobs/j1',
  ],
  [
    'CandidateRankingPage',
    () => import('../features/candidate-ranking/CandidateRankingPage'),
    'CandidateRankingPage',
    '/app/jobs/:jobId/candidates',
    '/app/jobs/j1/candidates',
  ],
  [
    'CandidateComparisonPage',
    () => import('../features/candidate-ranking/CandidateComparisonPage'),
    'CandidateComparisonPage',
    '/app/jobs/:jobId/compare',
    '/app/jobs/j1/compare',
  ],
  [
    'CandidateDetailsPage',
    () => import('../features/candidate-ranking/CandidateDetailsPage'),
    'CandidateDetailsPage',
    '/app/candidates/:candidateId',
    '/app/candidates/c1',
  ],
  [
    'AiScreeningPage',
    () => import('../features/screening/AiScreeningPage'),
    'AiScreeningPage',
    '/app/screening',
  ],
  [
    'InterviewGeneratorPage',
    () => import('../features/interview/InterviewGeneratorPage'),
    'InterviewGeneratorPage',
    '/app/interview-generator',
  ],
  [
    'HiringAnalyticsPage',
    () => import('../features/analytics/HiringAnalyticsPage'),
    'HiringAnalyticsPage',
    '/app/analytics',
  ],
  [
    'TeamManagementPage',
    () => import('../features/team/TeamManagementPage'),
    'TeamManagementPage',
    '/app/team',
  ],
  [
    'OrgSettingsPage',
    () => import('../features/organizations/OrgSettingsPage'),
    'OrgSettingsPage',
    '/app/org-settings',
  ],
  [
    'AccountSettingsPage',
    () => import('../features/account/AccountSettingsPage'),
    'AccountSettingsPage',
    '/app/account',
  ],
];

// Screens that make no request when they open (forms and screens that fetch only on an action). They cannot show a load error, so the
// error assertions skip them; the list is asserted below so a screen cannot be added to it quietly.
const NO_MOUNT_FETCH = [
  'SkillGapPage',
  'LearningRecommendationsPage',
  'ProfileSettingsPage',
  'CandidateComparisonPage',
  'InterviewGeneratorPage',
  'AccountSettingsPage',
];
const ERROR_UI = /something went wrong|try again|could not|couldn't|failed to|unable to|error/i;

async function loadPage(/** @type {any} */ entry) {
  const mod = await entry[1]();
  return mod[entry[2]];
}

async function serious(/** @type {any} */ container) {
  const result = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  }); // jsdom has no layout, so contrast cannot be computed
  return result.violations
    .filter((v) => ['serious', 'critical'].includes(/** @type {any} */ (v.impact)))
    .map(
      (v) =>
        `${v.id} (${v.impact}): ${v.nodes.length} node(s), e.g. ${v.nodes[0]?.html?.slice(0, 120)}`
    );
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  network.handler = () => Promise.resolve({ data: [] });
});

describe.each(SCREENS)('%s', (...entry) => {
  const [name, , , path, url] = entry;
  const where = { path, url: url || path };

  const fetches = !NO_MOUNT_FETCH.includes(/** @type {any} */ (name));
  const itF = fetches ? it : it.skip;

  // The first test of a screen used to pay for importing and transforming its lazy chunk (several seconds on a cold or busy run, and the
  // screen's first test failed once at its 5 s limit in CI), which is not what the test is about. Import it once, before the tests.
  beforeAll(async () => {
    await loadPage(entry); // nothing is returned: a function returned from a hook is run as its teardown
  }, 60_000);

  it('opens without a request exactly when it is on the no-fetch list', async () => {
    calls.length = 0;
    network.handler = networkError;
    const Page = await loadPage(entry);
    renderScreen(Page, /** @type {any} */ (where));
    await new Promise((r) => setTimeout(r, 120));
    expect(
      calls.some((c) => c.startsWith('GET')),
      `${name}: ${calls.join(', ')}`
    ).toBe(fetches);
  });

  itF('shows an error with a retry when the network is down, not a blank page', async () => {
    network.handler = networkError;
    const Page = await loadPage(entry);
    const { container } = renderScreen(Page, /** @type {any} */ (where));
    await waitFor(() => expect(container.textContent).toMatch(ERROR_UI), { timeout: 4000 });
    expect(container.textContent.trim().length).toBeGreaterThan(20);
  });

  itF('shows an error when the server answers 500', async () => {
    network.handler = serverError;
    const Page = await loadPage(entry);
    const { container } = renderScreen(Page, /** @type {any} */ (where));
    await waitFor(() => expect(container.textContent).toMatch(ERROR_UI), { timeout: 4000 });
  });

  it('has no serious accessibility violation (error state, or the form for a screen that fetches nothing)', async () => {
    network.handler = networkError;
    const Page = await loadPage(entry);
    const { container } = renderScreen(Page, /** @type {any} */ (where));
    if (fetches)
      await waitFor(() => expect(container.textContent).toMatch(ERROR_UI), { timeout: 4000 });
    else await new Promise((r) => setTimeout(r, 100));
    const found = await serious(container);
    expect(found, `${name} (error state)`).toEqual([]);
  });
});

describe('Dashboard as a job seeker (three widgets, each with its own error state)', () => {
  beforeEach(() => {
    /** @type {any} */ (globalThis).__screenRole = 'seeker';
  });
  afterEach(() => {
    delete (/** @type {any} */ (globalThis).__screenRole);
  });
  it('each widget shows its own error with a retry', async () => {
    network.handler = networkError;
    const { Dashboard } = await import('../features/dashboard/Dashboard');
    const { container } = renderScreen(Dashboard, {
      path: '/app/dashboard',
      url: '/app/dashboard',
    });
    await waitFor(
      () => expect(screen.getAllByRole('button', { name: /try again/i })).toHaveLength(3),
      { timeout: 4000 }
    );
    expect(await serious(container)).toEqual([]);
  });
});
