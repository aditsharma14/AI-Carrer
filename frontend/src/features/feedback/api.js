import { axiosClient } from '../../shared/api/axiosClient';

export const feedbackApi = {
  submit: (payload) => axiosClient.post('/feedback', payload).then((r) => r.data),
};
