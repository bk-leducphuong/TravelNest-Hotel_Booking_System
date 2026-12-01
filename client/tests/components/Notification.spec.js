import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { nextTick } from 'vue';
import { NotificationService } from '@/services/notification.service';
import { getUserSocket } from '@/services/userSocket';
import Notification from '@/components/Notification.vue';

vi.mock('vuex', () => ({
  mapGetters: () => ({
    isUserAuthenticated: () => true,
    getUserId: () => 'user-1',
  }),
}));

vi.mock('@/services/userSocket', () => ({
  getUserSocket: vi.fn(),
}));

vi.mock('@/services/notification.service', () => ({
  NotificationService: {
    getNotifications: vi.fn(),
    getUnreadCount: vi.fn(),
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
  },
}));

const notification = (overrides = {}) => ({
  id: 'n1',
  message: 'Your booking is confirmed',
  created_at: new Date().toISOString(),
  is_read: false,
  action_url: '/bookings/ABC123',
  ...overrides,
});

const PopoverStub = {
  props: ['visible'],
  template: '<div><slot name="reference" /><slot /></div>',
};

const openInbox = async (wrapper) => {
  wrapper.vm.isNotificationPopupVisible = true;
  await nextTick();
  await flushPromises();
};

const mountView = (push = vi.fn()) =>
  mount(Notification, {
    global: {
      stubs: { ElPopover: PopoverStub },
      mocks: {
        $t: (key) => key,
        $router: { push },
      },
    },
  });

describe('Notification (guest bell)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUserSocket.mockResolvedValue({ on: vi.fn(), off: vi.fn() });
    NotificationService.getUnreadCount.mockResolvedValue({ data: { unreadCount: 1 } });
    NotificationService.markAsRead.mockResolvedValue({ data: {} });
    NotificationService.getNotifications.mockResolvedValue({
      data: [notification()],
      meta: { page: 1, limit: 20, total: 1 },
    });
  });

  it('marks a notification read and opens its action URL', async () => {
    const push = vi.fn().mockResolvedValue(undefined);
    const wrapper = mountView(push);
    await flushPromises();
    await openInbox(wrapper);

    await wrapper.find('.notification-item').trigger('click');
    await flushPromises();

    expect(NotificationService.markAsRead).toHaveBeenCalledWith('n1');
    expect(push).toHaveBeenCalledWith('/bookings/ABC123');
  });

  it('does not navigate when the notification has no action URL', async () => {
    NotificationService.getNotifications.mockResolvedValue({
      data: [notification({ action_url: null })],
      meta: { page: 1, limit: 20, total: 1 },
    });
    const push = vi.fn();
    const wrapper = mountView(push);
    await flushPromises();
    await openInbox(wrapper);

    await wrapper.find('.notification-item').trigger('click');
    await flushPromises();

    expect(NotificationService.markAsRead).toHaveBeenCalledWith('n1');
    expect(push).not.toHaveBeenCalled();
  });

  it('never follows a protocol-relative action URL', async () => {
    NotificationService.getNotifications.mockResolvedValue({
      data: [notification({ action_url: '//evil.example/steal' })],
      meta: { page: 1, limit: 20, total: 1 },
    });
    const push = vi.fn();
    const wrapper = mountView(push);
    await flushPromises();
    await openInbox(wrapper);

    await wrapper.find('.notification-item').trigger('click');
    await flushPromises();

    expect(push).not.toHaveBeenCalled();
  });

  it('still closes the popover when the read mutation fails', async () => {
    NotificationService.markAsRead.mockRejectedValue(new Error('network down'));
    const push = vi.fn().mockResolvedValue(undefined);
    const wrapper = mountView(push);
    await flushPromises();
    await openInbox(wrapper);

    await wrapper.find('.notification-item').trigger('click');
    await flushPromises();

    expect(wrapper.vm.isNotificationPopupVisible).toBe(false);
    expect(wrapper.vm.feedback).toMatchObject({ type: 'error' });
    expect(push).toHaveBeenCalledWith('/bookings/ABC123');
  });
});
