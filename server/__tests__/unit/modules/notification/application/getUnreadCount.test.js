jest.mock('@modules/notification/infrastructure/notification.repository', () => ({
  countByCategory: jest.fn(),
  countUnreadByUserId: jest.fn(),
  findByUserId: jest.fn(),
  publicFields: (row) => row,
}));

const notificationRepository = require('@modules/notification/infrastructure/notification.repository');
const { getUnreadCount } = require('@modules/notification/application/getUnreadCount');
const { getNotifications } = require('@modules/notification/application/getNotifications');

describe('notification/application/getUnreadCount', () => {
  it('counts unread rows from the local repository by default', async () => {
    notificationRepository.countUnreadByUserId.mockResolvedValue(7);

    await expect(getUnreadCount('u1')).resolves.toBe(7);
    expect(notificationRepository.countUnreadByUserId).toHaveBeenCalledWith('u1');
    expect(notificationRepository.countByCategory).not.toHaveBeenCalled();
  });

  it('returns the per-category breakdown when asked', async () => {
    const breakdown = { booking: 2 };
    notificationRepository.countByCategory.mockResolvedValue(breakdown);

    await expect(getUnreadCount('u1', { byCategory: true })).resolves.toBe(breakdown);
    expect(notificationRepository.countUnreadByUserId).not.toHaveBeenCalled();
  });
});

describe('notification/application/getNotifications', () => {
  it('reads a page from the repository and preserves the public response shape', async () => {
    notificationRepository.findByUserId.mockResolvedValue({
      rows: [{ id: 'n1' }],
      count: 41,
    });

    const result = await getNotifications('u1', { page: 2, limit: 20, unreadOnly: true });

    expect(notificationRepository.findByUserId).toHaveBeenCalledWith('u1', {
      page: 2,
      limit: 20,
      offset: 20,
      unreadOnly: true,
      category: null,
      type: null,
      priority: null,
    });
    expect(result).toEqual({ notifications: [{ id: 'n1' }], page: 2, limit: 20, total: 41 });
  });

  it('defaults to page 1 and 20 per page', async () => {
    notificationRepository.findByUserId.mockResolvedValue({ rows: [], count: 0 });

    await expect(getNotifications('u1')).resolves.toEqual({
      notifications: [],
      page: 1,
      limit: 20,
      total: 0,
    });
  });
});
