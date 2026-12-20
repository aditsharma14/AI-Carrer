import { axiosClient } from '../../shared/api/axiosClient';

export const coachingApi = {
  getSkillGap: (/** @type {any} */ targetRole) =>
    axiosClient.get('/coaching/skill-gap', { params: { targetRole } }).then((r) => r.data),
  getLatestSkillGap: () => axiosClient.get('/coaching/skill-gap/latest').then((r) => r.data),
  listSessions: () => axiosClient.get('/coaching/sessions').then((r) => r.data),
  createSession: () => axiosClient.post('/coaching/sessions').then((r) => r.data),
  sendMessage: (/** @type {any} */ sessionId, /** @type {any} */ message) =>
    axiosClient.post(`/coaching/sessions/${sessionId}/messages`, { message }).then((r) => r.data),
  // The owner's decision on an action the coach paused to ask about. 'approve' makes the server do it, once.
  decideRun: (/** @type {any} */ runId, /** @type {any} */ decision) =>
    axiosClient.post(`/agent-runs/${runId}/decision`, { decision }).then((r) => r.data),
};
