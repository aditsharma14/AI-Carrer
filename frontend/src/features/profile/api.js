import { axiosClient } from '../../shared/api/axiosClient';

export const profileApi = {
  updateProfile: (/** @type {any} */ payload) =>
    axiosClient.patch('/users/me', payload).then((r) => r.data),
  // Nothing changes until the link sent to the new address is opened (P2-15).
  requestEmailChange: (/** @type {any} */ payload) =>
    axiosClient.post('/users/me/email', payload).then((r) => r.data),
  changePassword: (/** @type {any} */ payload) =>
    axiosClient.post('/users/me/password', payload).then((r) => r.data),
  // Both repeat the password: the server checks it again before it reads or deletes anything (DATA-02).
  exportAccount: (/** @type {any} */ password) =>
    axiosClient.post('/users/me/export', { password }).then((r) => r.data),
  deleteAccount: (/** @type {any} */ { password, confirm }) =>
    axiosClient.delete('/users/me', { data: { password, confirm } }).then((r) => r.data),
};
