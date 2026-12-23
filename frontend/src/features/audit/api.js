import { axiosClient } from '../../shared/api/axiosClient';

export const auditApi = {
  list: (/** @type {any} */ { cursor, action } = {}) =>
    axiosClient
      .get('/audit-log', { params: { cursor, action: action || undefined } })
      .then((r) => r.data),
};
