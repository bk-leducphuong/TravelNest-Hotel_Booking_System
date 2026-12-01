jest.mock('@modules/notification/infrastructure/notification.repository', () => ({
  markAllAsReadByUserId: jest.fn(),
}));

const notificationRepository = require('@modules/notification/infrastructure/notification.repository');
const {
  markAllNotificationsAsRead,
} = require('@modules/notification/application/markAllNotificationsAsRead');

describe('notification/application/markAllNotificationsAsRead', () => {
  it('returns the number of rows updated by the repository', async () => {
    notificationRepository.markAllAsReadByUserId.mockResolvedValue([4]);

    await expect(markAllNotificationsAsRead('u1')).resolves.toBe(4);
    expect(notificationRepository.markAllAsReadByUserId).toHaveBeenCalledWith('u1');
  });

  it('is idempotent when nothing is unread', async () => {
    notificationRepository.markAllAsReadByUserId.mockResolvedValue([0]);

    await expect(markAllNotificationsAsRead('u1')).resolves.toBe(0);
  });
});
