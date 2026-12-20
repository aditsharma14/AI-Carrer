import { axiosClient } from '../../shared/api/axiosClient';

export const resumesApi = {
  list: (/** @type {any} */ { cursor } = {}) =>
    axiosClient.get('/resumes', { params: { cursor } }).then((r) => r.data),
  get: (/** @type {any} */ resumeId) => axiosClient.get(`/resumes/${resumeId}`).then((r) => r.data),
  // The upload route is POST /resumes/upload and reads the multipart field "resume".
  // (This used to post a field called "file" to POST /resumes, which is the manual-create
  // handler, so no upload from the UI could ever work.) It answers 202 { jobId, resumeId }:
  // parsing happens on a worker, and the resume stays 'processing' until it finishes.
  upload: (/** @type {any} */ file) => {
    const form = new FormData();
    form.append('resume', file);
    return axiosClient
      .post('/resumes/upload', form, { headers: { 'Content-Type': 'multipart/form-data' } })
      .then((r) => r.data);
  },
  // Manual create is POST /resumes (there is no /resumes/manual route).
  createManual: (/** @type {any} */ payload) =>
    axiosClient.post('/resumes', payload).then((r) => r.data),
  update: (/** @type {any} */ resumeId, /** @type {any} */ payload) =>
    axiosClient.patch(`/resumes/${resumeId}`, payload).then((r) => r.data),
  remove: (/** @type {any} */ resumeId) =>
    axiosClient.delete(`/resumes/${resumeId}`).then((r) => r.data),
  requestAtsScore: (/** @type {any} */ resumeId, /** @type {any} */ jobId) =>
    axiosClient.post(`/resumes/${resumeId}/ats-score`, { jobId }).then((r) => r.data),
  requestReview: (/** @type {any} */ resumeId) =>
    axiosClient.post(`/resumes/${resumeId}/review`).then((r) => r.data),
};
