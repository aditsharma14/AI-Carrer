import { useMutation } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { profileApi } from './api';

export function useUpdateProfile() {
  return useMutation({
    mutationFn: profileApi.updateProfile,
    onSuccess: () => toast.success('Profile updated'),
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: profileApi.changePassword,
    // The server ends every session when the password changes, this one included.
    onSuccess: () => toast.success('Password changed. Please sign in again.'),
  });
}

export function useRequestEmailChange() {
  return useMutation({ mutationFn: profileApi.requestEmailChange });
}
