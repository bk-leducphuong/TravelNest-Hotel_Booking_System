import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createI18n } from 'vue-i18n';
import en from '@/locales/en.json';
import BookingRecord from '@/components/booking/BookingRecord.vue';
import { BookingService } from '@/services/booking.service';
const { socketMock } = vi.hoisted(() => {
  const handlers = new Map();
  return {
    socketMock: {
      handlers,
      on: vi.fn((event, handler) => handlers.set(event, handler)),
      off: vi.fn((event) => handlers.delete(event)),
    },
  };
});
vi.mock('@/services/userSocket', () => ({
  getUserSocket: vi.fn().mockResolvedValue(socketMock),
}));
vi.mock('@/services/booking.service', () => ({
  BookingService: {
    getBookingByCode: vi.fn(),
    getRefundStatus: vi.fn().mockResolvedValue({ data: { decision: { outcome: 'no_refund' } } }),
  },
}));
const mountRecord = (code = 'TN123') =>
  mount(BookingRecord, {
    props: { code },
    global: {
      plugins: [createI18n({ legacy: true, locale: 'en', messages: { en } })],
      stubs: { RouterLink: { template: '<a><slot /></a>' }, MediaImage: true },
    },
  });
describe('URL-loaded booking record', () => {
  beforeEach(() => vi.clearAllMocks());
  it('loads its code directly and shows real status, dates and total', async () => {
    BookingService.getBookingByCode.mockResolvedValue({
      data: {
        booking_code: 'TN123',
        status: 'pending_payment',
        check_in_date: '2026-11-10',
        check_out_date: '2026-11-13',
        total_price: '240.50',
        hotel: { name: 'Actual hotel' },
      },
    });
    const wrapper = mountRecord();
    await flushPromises();
    expect(BookingService.getBookingByCode).toHaveBeenCalledWith('TN123');
    expect(wrapper.text()).toContain('Actual hotel');
    expect(wrapper.find('h1').text()).toBe('Awaiting payment');
    expect(wrapper.text()).toContain('3 nights');
    expect(wrapper.text()).toContain('240.50');
    expect(wrapper.text()).not.toMatch(/4338|Chalet|Genius|PKR/);
    wrapper.unmount();
  });
  it('distinguishes failed fetch from empty data and supports retry', async () => {
    BookingService.getBookingByCode
      .mockRejectedValueOnce({ response: { status: 503 } })
      .mockResolvedValueOnce({
        data: { booking_code: 'TN123', status: 'cancelled', hotel: { name: 'Recovered' } },
      });
    const wrapper = mountRecord();
    await flushPromises();
    expect(wrapper.find('[role=alert]').text()).toContain(en.guest.loadFailed);
    await wrapper.find('[role=alert] button').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Recovered');
    expect(wrapper.find('[role=alert]').exists()).toBe(false);
    wrapper.unmount();
  });
  it('renders refund tracking for a cancelled booking', async () => {
    BookingService.getBookingByCode.mockResolvedValue({
      data: {
        id: 'b1',
        booking_code: 'TN123',
        status: 'cancelled',
        check_in_date: '2026-11-10',
        check_out_date: '2026-11-13',
        total_price: '240.50',
        hotel: { name: 'Cancelled hotel' },
      },
    });
    BookingService.getRefundStatus.mockResolvedValue({
      data: {
        decision: {
          outcome: 'refund_required',
          quote: { cancellationFee: 0, etaDays: { min: 5, max: 10 } },
        },
        refund: {
          amount: 240.5,
          currency: 'USD',
          status: 'processing',
          workflowState: 'provider_pending',
          eligibility: 'eligible',
        },
      },
    });

    const wrapper = mountRecord();
    await flushPromises();

    expect(BookingService.getRefundStatus).toHaveBeenCalledWith('b1');
    expect(wrapper.text()).toContain(en.guest.cancel.trackingTitle);
    expect(wrapper.text()).toContain('$240.50');
    wrapper.unmount();
  });

  it('refreshes when the booking:updated socket event matches this booking', async () => {
    BookingService.getBookingByCode
      .mockResolvedValueOnce({
        data: {
          id: 'b1',
          booking_code: 'TN123',
          status: 'pending_payment',
          check_in_date: '2026-11-10',
          check_out_date: '2026-11-13',
          total_price: '240.50',
          hotel: { name: 'Actual hotel' },
        },
      })
      .mockResolvedValueOnce({
        data: {
          id: 'b1',
          booking_code: 'TN123',
          status: 'confirmed',
          check_in_date: '2026-11-10',
          check_out_date: '2026-11-13',
          total_price: '240.50',
          hotel: { name: 'Actual hotel' },
        },
      });

    const wrapper = mountRecord();
    await flushPromises();
    expect(wrapper.find('h1').text()).toBe('Awaiting payment');

    socketMock.handlers.get('booking:updated')({
      bookingId: 'b1',
      bookingCode: 'TN123',
      status: 'confirmed',
      paymentStatus: 'succeeded',
    });
    await flushPromises();

    expect(BookingService.getBookingByCode).toHaveBeenCalledTimes(2);
    expect(wrapper.find('h1').text()).toBe('Confirmed');
    wrapper.unmount();
  });

  it('does not let an earlier code overwrite a later navigation', async () => {
    let resolveOld;
    BookingService.getBookingByCode
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          })
      )
      .mockResolvedValueOnce({ data: { booking_code: 'NEW', hotel: { name: 'New hotel' } } });
    const wrapper = mountRecord('OLD');
    await wrapper.setProps({ code: 'NEW' });
    await flushPromises();
    resolveOld({ data: { booking_code: 'OLD', hotel: { name: 'Old hotel' } } });
    await flushPromises();
    expect(wrapper.text()).toContain('New hotel');
    expect(wrapper.text()).not.toContain('Old hotel');
    wrapper.unmount();
  });
});
