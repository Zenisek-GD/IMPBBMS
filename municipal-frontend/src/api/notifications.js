import { apiClient } from './client'

export const fetchNotifications = (params = {}, signal) =>
  apiClient.get('/notifications', { params, signal }).then((res) => res.data)

export const connectNotificationStream = () =>
  typeof EventSource === 'function'
    ? new EventSource(apiClient.getUri({ url: '/notifications/live' }), { withCredentials: true })
    : null

export const markRead = (id) => apiClient.post(`/notifications/${id}/read`).then((res) => res.data)

export const markAllRead = () => apiClient.post('/notifications/read-all').then((res) => res.data)
