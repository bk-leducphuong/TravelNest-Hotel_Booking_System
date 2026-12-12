jest.mock('@modules/notification/services/inbox.service', () => ({
  getNotifications: jest.fn(),
  getUnreadCount: jest.fn(),
  markAllNotificationsAsRead: jest.fn(),
  markNotificationAsRead: jest.fn(),
}));

const notificationUseCases = {
  getNotifications: require('@modules/notification/services/inbox.service').getNotifications,
  getUnreadCount: require('@modules/notification/services/inbox.service').getUnreadCount,
  markAllNotificationsAsRead: require('@modules/notification/services/inbox.service')
    .markAllNotificationsAsRead,
  markNotificationAsRead: require('@modules/notification/services/inbox.service')
    .markNotificationAsRead,
};
const controller = require('@modules/notification/notification.controller');

describe('notification/notification.controller', () => {
  it('passes the Joi-sanitized boolean unreadOnly through to the use case', async () => {
    notificationUseCases.getNotifications.mockResolvedValue({
      notifications: [],
      page: 1,
      limit: 20,
      total: 0,
    });

    const req = {
      user: { id: 'u1' },
      query: { page: 1, limit: 20, unreadOnly: true },
    };
    const res = global.testUtils.mockResponse();

    await controller.getNotifications(req, res);

    expect(notificationUseCases.getNotifications).toHaveBeenCalledWith('u1', {
      page: 1,
      limit: 20,
      unreadOnly: true,
      category: null,
      type: null,
      priority: null,
    });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      data: [],
      meta: { page: 1, limit: 20, total: 0 },
    });
  });

  it('defaults unreadOnly to false when the schema omits it', async () => {
    notificationUseCases.getNotifications.mockResolvedValue({
      notifications: [],
      page: 1,
      limit: 20,
      total: 0,
    });

    await controller.getNotifications(
      { user: { id: 'u1' }, query: { page: 1, limit: 20 } },
      global.testUtils.mockResponse()
    );

    expect(notificationUseCases.getNotifications).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ unreadOnly: false })
    );
  });

  it('forwards category, type and priority filters to the use case', async () => {
    notificationUseCases.getNotifications.mockResolvedValue({
      notifications: [],
      page: 1,
      limit: 20,
      total: 0,
    });

    await controller.getNotifications(
      {
        user: { id: 'u1' },
        query: {
          page: 1,
          limit: 20,
          unreadOnly: false,
          category: 'booking',
          type: 'booking_confirmed',
          priority: 'high',
        },
      },
      global.testUtils.mockResponse()
    );

    expect(notificationUseCases.getNotifications).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({
        category: 'booking',
        type: 'booking_confirmed',
        priority: 'high',
      })
    );
  });

  it('returns the unread count in the stable envelope', async () => {
    notificationUseCases.getUnreadCount.mockResolvedValue(3);
    const res = global.testUtils.mockResponse();

    await controller.getUnreadCount({ user: { id: 'u1' } }, res);

    expect(res.json).toHaveBeenCalledWith({ data: { unreadCount: 3 } });
  });
});
