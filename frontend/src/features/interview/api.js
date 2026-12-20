import { axiosClient } from '../../shared/api/axiosClient';

export const interviewApi = {
  // Shared by the seeker's practice flow and the recruiter's Interview
  // Generator — same endpoint, different payload (targetRole vs. jobId).
  generate: (/** @type {any} */ payload) =>
    axiosClient.post('/interviews/generate', payload).then((r) => r.data),

  listMockSessions: (/** @type {any} */ { cursor } = {}) =>
    axiosClient.get('/interviews/mock-sessions', { params: { cursor } }).then((r) => r.data),
  startMockSession: (/** @type {any} */ payload) =>
    axiosClient.post('/interviews/mock-sessions', payload).then((r) => r.data),
  getMockSession: (/** @type {any} */ sessionId) =>
    axiosClient.get(`/interviews/mock-sessions/${sessionId}`).then((r) => r.data),
  respond: (/** @type {any} */ sessionId, /** @type {any} */ answer) =>
    axiosClient
      .post(`/interviews/mock-sessions/${sessionId}/respond`, { answer })
      .then((r) => r.data),
};
