import { axiosClient } from '../../shared/api/axiosClient';

export const authApi = {
  signup: (payload) => axiosClient.post('/auth/signup', payload).then((r) => r.data),
  login: (payload) => axiosClient.post('/auth/login', payload).then((r) => r.data),
  // Public demo (server answers 404 unless DEMO_MODE=true).
  demoAccounts: () => axiosClient.get('/demo/accounts').then((r) => r.data),
  demoLogin: (account) => axiosClient.post('/demo/login', { account }).then((r) => r.data),
  refresh: () => axiosClient.post('/auth/refresh').then((r) => r.data),
  me: () => axiosClient.get('/auth/me').then((r) => r.data),
  logout: () => axiosClient.post('/auth/logout').then((r) => r.data),
  logoutEverywhere: () => axiosClient.post('/auth/logout-all').then((r) => r.data),
  // Password reset and email verification (AUTH-01). The token comes from the link in the email.
  forgotPassword: (email) =>
    axiosClient.post('/auth/forgot-password', { email }).then((r) => r.data),
  resetPassword: ({ token, password }) =>
    axiosClient.post('/auth/reset-password', { token, password }).then((r) => r.data),
  verifyEmail: (token) => axiosClient.post('/auth/verify-email', { token }).then((r) => r.data),
  resendVerification: () => axiosClient.post('/auth/verify-email/resend').then((r) => r.data),
};
