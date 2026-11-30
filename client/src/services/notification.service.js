import http from './http'

export const NotificationService = {
  getNotifications(params = {}) {
    return http.get('/notifications', { params })
  },

  getUnreadCount() {
    return http.get('/notifications/unread-count')
  },

  getPreferences() {
    return http.get('/notifications/preferences')
  },

  updatePreferences(preferences) {
    return http.patch('/notifications/preferences', preferences)
  },

  markAllAsRead() {
    return http.patch('/notifications/read-all')
  },

  markAsRead(notificationId) {
    return http.patch(`/notifications/${notificationId}/read`)
  }
}
