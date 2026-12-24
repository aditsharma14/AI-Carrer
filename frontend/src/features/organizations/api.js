import { axiosClient } from '../../shared/api/axiosClient';

export const organizationsApi = {
  listMyMemberships: () => axiosClient.get('/organizations/my-memberships').then((r) => r.data),
  getSettings: () => axiosClient.get('/organizations/settings').then((r) => r.data),
  updateSettings: (/** @type {any} */ payload) =>
    axiosClient.patch('/organizations/settings', payload).then((r) => r.data),
  listMembers: () => axiosClient.get('/organizations/members').then((r) => r.data),
  inviteMember: (/** @type {any} */ payload) =>
    axiosClient.post('/organizations/invites', payload).then((r) => r.data),
  listInvites: () => axiosClient.get('/organizations/invites').then((r) => r.data),
  cancelInvite: (/** @type {any} */ inviteId) =>
    axiosClient.delete(`/organizations/invites/${inviteId}`).then((r) => r.data),
  listMyInvites: () => axiosClient.get('/invites').then((r) => r.data),
  acceptInvite: (/** @type {any} */ inviteId) =>
    axiosClient.post(`/invites/${inviteId}/accept`).then((r) => r.data),
  declineInvite: (/** @type {any} */ inviteId) =>
    axiosClient.post(`/invites/${inviteId}/decline`).then((r) => r.data),
  changeMemberRole: (
    /** @type {{ membershipId: string, role: string, expectedRole?: string }} */ {
      membershipId,
      role,
      expectedRole,
    }
  ) =>
    axiosClient
      .patch(`/organizations/members/${membershipId}`, {
        role,
        ...(expectedRole ? { expectedRole } : {}),
      })
      .then((r) => r.data),
  removeMember: (/** @type {any} */ membershipId) =>
    axiosClient.delete(`/organizations/members/${membershipId}`).then((r) => r.data),
};
