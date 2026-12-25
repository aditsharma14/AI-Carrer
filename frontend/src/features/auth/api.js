import { axiosClient } from '../../shared/api/axiosClient';
import { retryWhenBusy } from '../../shared/api/busyRetry';

export const authApi = {
  signup: (/** @type {import('../../shared/api/apiTypes').PostAuthSignupBody} */ payload) =>
    retryWhenBusy(() => axiosClient.post('/auth/signup', payload).then((r) => r.data)),
  // What a signup link from an invitation email was sent for (address, organization, role). Spends nothing.
  invitationPreview: (/** @type {string} */ inviteToken) =>
    axiosClient.post('/auth/invitation', { inviteToken }).then((r) => r.data),
  login: (/** @type {import('../../shared/api/apiTypes').PostAuthLoginBody} */ payload) =>
    retryWhenBusy(() => axiosClient.post('/auth/login', payload).then((r) => r.data)),
  // Public demo (server answers 404 unless DEMO_MODE=true).
  demoAccounts: () => axiosClient.get('/demo/accounts').then((r) => r.data),
  demoLogin: (/** @type {any} */ account) =>
    axiosClient.post('/demo/login', { account }).then((r) => r.data),
  refresh: () => axiosClient.post('/auth/refresh').then((r) => r.data),
  me: () => axiosClient.get('/auth/me').then((r) => r.data),
  logout: () => axiosClient.post('/auth/logout').then((r) => r.data),
  logoutEverywhere: () => axiosClient.post('/auth/logout-all').then((r) => r.data),
  // Password reset and email verification. The token comes from the link in the email.
  forgotPassword: (
    /** @type {import('../../shared/api/apiTypes').PostAuthForgotPasswordBody['email']} */ email
  ) => axiosClient.post('/auth/forgot-password', { email }).then((r) => r.data),
  resetPassword: (
    /** @type {import('../../shared/api/apiTypes').PostAuthResetPasswordBody} */ { token, password }
  ) =>
    retryWhenBusy(() =>
      axiosClient.post('/auth/reset-password', { token, password }).then((r) => r.data)
    ),
  verifyEmail: (
    /** @type {import('../../shared/api/apiTypes').PostAuthVerifyEmailBody['token']} */ token
  ) => axiosClient.post('/auth/verify-email', { token }).then((r) => r.data),
  confirmEmailChange: (/** @type {string} */ token) =>
    axiosClient.post('/auth/confirm-email-change', { token }).then((r) => r.data),
  resendVerification: () => axiosClient.post('/auth/verify-email/resend').then((r) => r.data),
};
