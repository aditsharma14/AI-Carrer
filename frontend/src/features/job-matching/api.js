import { axiosClient } from '../../shared/api/axiosClient';

export const jobMatchingApi = {
  // Returns open jobs already scored against the current seeker's resume by
  // the Job Matcher AI service (embedding shortlist -> LLM refine, see
  // docs/ARCHITECTURE.md §5.2) — the list itself is never computed client-side.
  listMatches: (/** @type {any} */ { cursor, search } = {}) =>
    axiosClient.get('/jobs/matches', { params: { cursor, search } }).then((r) => r.data),
  getJobMatch: (/** @type {any} */ jobId) =>
    axiosClient.get(`/jobs/${jobId}/match`).then((r) => r.data),
  // 201 { id, status } on success; 409 if already applied; 400 if the seeker has no resume.
  apply: (/** @type {any} */ jobId) => axiosClient.post(`/jobs/${jobId}/apply`).then((r) => r.data),
};
