import { axiosClient } from '../../shared/api/axiosClient';

export const jobsApi = {
  list: (/** @type {any} */ { cursor, search, status } = {}) =>
    axiosClient.get('/jobs', { params: { cursor, search, status } }).then((r) => r.data),
  get: (/** @type {any} */ jobId) => axiosClient.get(`/jobs/${jobId}`).then((r) => r.data),
  create: (/** @type {import('../../shared/api/apiTypes').PostJobsBody} */ payload) =>
    axiosClient.post('/jobs', payload).then((r) => r.data),
  update: (
    /** @type {any} */ jobId,
    /** @type {import('../../shared/api/apiTypes').PatchJobsJobIdBody} */ payload
  ) => axiosClient.patch(`/jobs/${jobId}`, payload).then((r) => r.data),
  // Always async — batch-scores every applicant against this job (see
  // docs/ARCHITECTURE.md §5.2 Job Matcher) — so this always returns { jobId }
  // to poll, never a direct result.
  triggerMatching: (/** @type {any} */ jobId) =>
    axiosClient.post(`/jobs/${jobId}/match`).then((r) => r.data),
};
