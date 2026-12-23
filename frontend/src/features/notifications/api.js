import { axiosClient } from '../../shared/api/axiosClient';

export const notificationsApi = {
  list: () => axiosClient.get('/notifications').then((r) => r.data),
  unreadCount: () => axiosClient.get('/notifications/unread-count').then((r) => r.data),
  markRead: (/** @type {any} */ id) => axiosClient.post(`/notifications/${id}/read`),
  markAllRead: () => axiosClient.post('/notifications/read-all'),
};
