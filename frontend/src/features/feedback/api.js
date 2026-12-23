import { axiosClient } from '../../shared/api/axiosClient';

export const feedbackApi = {
  submit: (/** @type {any} */ payload) =>
    axiosClient.post('/feedback', payload).then((r) => r.data),
  list: () => axiosClient.get('/feedback').then((r) => r.data),
};
