import { axiosClient } from '../../shared/api/axiosClient';

export const profileApi = {
  updateProfile: (payload) => axiosClient.patch('/users/me', payload).then((r) => r.data),
  changePassword: (payload) => axiosClient.post('/users/me/password', payload).then((r) => r.data),
  // Both repeat the password: the server checks it again before it reads or deletes anything (DATA-02).
  exportAccount: (password) =>
    axiosClient.post('/users/me/export', { password }).then((r) => r.data),
  deleteAccount: ({ password, confirm }) =>
    axiosClient.delete('/users/me', { data: { password, confirm } }).then((r) => r.data),
};
