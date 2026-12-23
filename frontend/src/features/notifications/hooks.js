import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notificationsApi } from './api';

// The bell polls the count once a minute; the list is read only when the menu is opened.
export function useUnreadCount() {
  return useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: notificationsApi.unreadCount,
    refetchInterval: 60_000,
  });
}

export function useNotifications(/** @type {boolean} */ enabled) {
  return useQuery({ queryKey: ['notifications', 'list'], queryFn: notificationsApi.list, enabled });
}

function useRefreshing(/** @type {(arg: any) => Promise<any>} */ mutationFn) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });
}

export function useMarkRead() {
  return useRefreshing(notificationsApi.markRead);
}

export function useMarkAllRead() {
  return useRefreshing(() => notificationsApi.markAllRead());
}
