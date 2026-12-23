import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { organizationsApi } from './api';
import { useOrg } from './OrgContext';

export function useOrgSettings() {
  const { activeOrgId } = useOrg();
  return useQuery({
    queryKey: ['org', activeOrgId, 'settings'],
    queryFn: organizationsApi.getSettings,
    enabled: !!activeOrgId,
  });
}

export function useUpdateOrgSettings() {
  const { activeOrgId } = useOrg();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: organizationsApi.updateSettings,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['org', activeOrgId, 'settings'] });
      toast.success('Organization settings updated');
    },
  });
}

export function useOrgMembers() {
  const { activeOrgId } = useOrg();
  return useQuery({
    queryKey: ['org', activeOrgId, 'members'],
    queryFn: organizationsApi.listMembers,
    enabled: !!activeOrgId,
  });
}

// What is still waiting for an answer, for the people who manage the organization (the server refuses anyone else).
export function useOrgInvites() {
  const { activeOrgId, role } = useOrg();
  return useQuery({
    queryKey: ['org', activeOrgId, 'invites'],
    queryFn: organizationsApi.listInvites,
    enabled: !!activeOrgId && role === 'org_admin',
  });
}

export function useCancelInvite() {
  const { activeOrgId } = useOrg();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: organizationsApi.cancelInvite,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['org', activeOrgId, 'invites'] });
      toast.success('Invitation cancelled');
    },
  });
}

// The signed-in person's own invitations. Not tied to the active organization: they come from organizations the person is not in yet.
export function useMyInvites() {
  return useQuery({ queryKey: ['invites'], queryFn: organizationsApi.listMyInvites });
}

export function useAcceptInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (/** @type {{ id: string; orgName: string }} */ invite) =>
      organizationsApi.acceptInvite(invite.id),
    // Accepting changes which organizations the person belongs to, so the list the whole app reads from is fetched again.
    onSuccess: (_data, invite) => {
      queryClient.invalidateQueries({ queryKey: ['memberships'] });
      queryClient.invalidateQueries({ queryKey: ['invites'] });
      toast.success(`You joined ${invite.orgName}`);
    },
    onError: () => {
      queryClient.invalidateQueries({ queryKey: ['invites'] });
      toast.error('That invitation is no longer available.');
    },
  });
}

export function useDeclineInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (/** @type {{ id: string; orgName: string }} */ invite) =>
      organizationsApi.declineInvite(invite.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['invites'] });
      toast.success('Invitation declined');
    },
    onError: () => {
      queryClient.invalidateQueries({ queryKey: ['invites'] });
      toast.error('That invitation is no longer available.');
    },
  });
}

export function useInviteMember() {
  const { activeOrgId } = useOrg();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: organizationsApi.inviteMember,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['org', activeOrgId, 'members'] });
      queryClient.invalidateQueries({ queryKey: ['org', activeOrgId, 'invites'] });
      toast.success('Invite sent');
    },
  });
}

export function useChangeMemberRole() {
  const { activeOrgId } = useOrg();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: organizationsApi.changeMemberRole,
    onSuccess: () => toast.success('Role changed'),
    // The server says why (for example that this is the only active administrator).
    onError: (/** @type {any} */ error) => {
      toast.error(error?.message || 'Could not change this role.');
    },
    // Either way the list is read again, so a refused change shows the role the member really has.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['org', activeOrgId, 'members'] }),
  });
}

export function useRemoveMember() {
  const { activeOrgId } = useOrg();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: organizationsApi.removeMember,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['org', activeOrgId, 'members'] });
      toast.success('Member removed');
    },
    // The server says why (for example that this is the only active administrator).
    onError: (/** @type {any} */ error) => {
      toast.error(error?.message || 'Could not remove this member.');
    },
  });
}
