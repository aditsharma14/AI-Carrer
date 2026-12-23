import { axiosClient } from '../../shared/api/axiosClient';

export const candidateSearchApi = {
  search: (/** @type {any} */ { q, jobId }) =>
    axiosClient
      .get('/candidates/search', { params: { q, jobId: jobId || undefined } })
      .then((r) => r.data),
};
