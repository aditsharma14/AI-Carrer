import { axiosClient } from '../../shared/api/axiosClient';

export const applicationsApi = {
  listMine: (/** @type {any} */ { cursor } = {}) =>
    axiosClient.get('/applications', { params: { cursor } }).then((r) => r.data),
  withdraw: (/** @type {any} */ applicationId) =>
    axiosClient.post(`/applications/${applicationId}/withdraw`).then((r) => r.data),
};
