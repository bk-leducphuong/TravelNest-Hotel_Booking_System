jest.mock('@modules/notification/infrastructure/notification.repository', () => ({
  findById: jest.fn(),
  markAsReadById: jest.fn(),
}));

const notificationRepository = require('@modules/notification/infrastructure/notification.repository');
const {
  markNotificationAsRead,
} = require('@modules/notification/application/markNotificationAsRead');

describe('notification/application/markNotificationAsRead', () => {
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
