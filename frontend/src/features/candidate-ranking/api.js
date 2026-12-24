import { axiosClient } from '../../shared/api/axiosClient';

export const candidatesApi = {
  // GET /jobs/:jobId/candidates?sort=score&cursor=... — see docs/ARCHITECTURE.md
  // §13. Ranking itself is a cheap re-sort over already-computed match scores,
  // so this is a plain paginated read, not an AI job to poll.
  listRanked: (/** @type {any} */ jobId, /** @type {any} */ { cursor, sort = 'score' } = {}) =>
    axiosClient.get(`/jobs/${jobId}/candidates`, { params: { cursor, sort } }).then((r) => r.data),

  getCandidate: (/** @type {any} */ candidateId, /** @type {any} */ { jobId } = {}) =>
    axiosClient.get(`/candidates/${candidateId}`, { params: { jobId } }).then((r) => r.data),

  // Moves an application to its next pipeline stage. The server owns the rules and
  // answers 409 for a move that is not allowed (or when someone else moved it first).
  updateStatus: (
    /** @type {any} */ jobId,
    /** @type {any} */ applicationId,
    /** @type {any} */ status,
    /** @type {any} */ expectedStatus
  ) =>
    axiosClient
      // expectedStatus: the stage the recruiter saw, so a move onto someone else's newer decision is refused (409 STALE_EDIT)
      .patch(`/jobs/${jobId}/applications/${applicationId}/status`, {
        status,
        ...(expectedStatus ? { expectedStatus } : {}),
      })
      .then((r) => r.data),

  // Sync-if-cache-warm (Candidate Summary Generator, §5.2) — returns the
  // summary directly, never a { jobId } to poll.
  getSummary: (/** @type {any} */ jobId, /** @type {any} */ candidateId) =>
    axiosClient.post(`/jobs/${jobId}/candidates/${candidateId}/summary`).then((r) => r.data),
};
