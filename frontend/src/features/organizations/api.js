import { axiosClient } from '../../shared/api/axiosClient';

export const organizationsApi = {
  listMyMemberships: () => axiosClient.get('/organizations/my-memberships').then((r) => r.data),
  getSettings: () => axiosClient.get('/organizations/settings').then((r) => r.data),
  updateSettings: (/** @type {any} */ payload) =>
    axiosClient.patch('/organizations/settings', payload).then((r) => r.data),
  listMembers: () => axiosClient.get('/organizations/members').then((r) => r.data),
  inviteMember: (/** @type {any} */ payload) =>
    axiosClient.post('/organizations/invites', payload).then((r) => r.data),
  removeMember: (/** @type {any} */ membershipId) =>
    axiosClient.delete(`/organizations/members/${membershipId}`).then((r) => r.data),
};
