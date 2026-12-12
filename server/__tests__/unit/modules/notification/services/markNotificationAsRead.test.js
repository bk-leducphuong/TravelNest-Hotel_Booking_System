jest.mock('@modules/notification/repositories/notification.repository', () => ({
  findById: jest.fn(),
  markAsReadById: jest.fn(),
}));

const notificationRepository = require('@modules/notification/repositories/notification.repository');
const { markNotificationAsRead } = require('@modules/notification/services/inbox.service');

describe('notification/services/markNotificationAsRead', () => {
  it('marks an owned notification as read', async () => {
    notificationRepository.findById.mockResolvedValue({ id: 'n1', receiver_id: 'u1' });

    await expect(markNotificationAsRead('n1', 'u1')).resolves.toEqual({
      notificationId: 'n1',
      isRead: true,
    });
    expect(notificationRepository.markAsReadById).toHaveBeenCalledWith('n1');
  });

  it('rejects another user reading the notification', async () => {
    notificationRepository.findById.mockResolvedValue({ id: 'n1', receiver_id: 'u2' });

    await expect(markNotificationAsRead('n1', 'u1')).rejects.toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    });
    expect(notificationRepository.markAsReadById).not.toHaveBeenCalled();
  });

  it('returns 404 for a missing notification', async () => {
    notificationRepository.findById.mockResolvedValue(null);

    await expect(markNotificationAsRead('n1', 'u1')).rejects.toMatchObject({
      statusCode: 404,
      code: 'NOTIFICATION_NOT_FOUND',
    });
  });
});
