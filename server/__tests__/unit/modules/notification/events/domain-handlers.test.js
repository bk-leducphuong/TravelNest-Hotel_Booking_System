jest.mock('@modules/notification/services/createFromEvent', () => ({
  createFromEvent: jest.fn(),
}));
jest.mock('@modules/notification/repositories/recipient-lookups', () => ({
  getBookingContext: jest.fn(),
  getBookingByCode: jest.fn(),
  getHotelContext: jest.fn(),
  resolveHotelRecipients: jest.fn(),
  resolvePrimaryOwner: jest.fn(),
  getUserRecipient: jest.fn(),
}));

const { createFromEvent } = require('@modules/notification/services/createFromEvent');
const lookups = require('@modules/notification/repositories/recipient-lookups');
const { handleDomainEvent } = require('@modules/notification/events/domain-handlers');
const { getTemplateDefinition } = require('@modules/notification/rules/template-registry');
const { renderEmail } = require('@modules/notification/rules/render-template');

const booking = {
  id: 'b1',
  buyer_id: 'guest',
  hotel_id: 'h1',
  booking_code: 'ABC',
  status: 'confirmed',
  check_in_date: '2026-12-05',
  check_out_date: '2026-12-08',
  total_price: 125,
  currency: 'USD',
};

describe('notification local event pipeline', () => {
  beforeEach(() => {
    lookups.getBookingContext.mockResolvedValue(booking);
    lookups.getBookingByCode.mockResolvedValue(booking);
    lookups.getHotelContext.mockResolvedValue({ name: 'Hotel', timezone: 'Asia/Ho_Chi_Minh' });
    lookups.resolveHotelRecipients.mockResolvedValue(['owner']);
    lookups.resolvePrimaryOwner.mockResolvedValue('owner');
    lookups.getUserRecipient.mockImplementation(async (userId) => ({
      userId,
      name: userId,
      email: `${userId}@example.test`,
      locale: 'vi',
    }));
    createFromEvent.mockResolvedValue({ notifications: [], deliveryCount: 4 });
  });

  it('creates guest and property intents from one payment fact, each owning both channels', async () => {
    await handleDomainEvent({
      event_key: 'payment-succeeded-pi1',
      event_type: 'payment.succeeded',
      payload: { bookingId: 'b1', amount: 125, currency: 'USD', numberOfGuests: 2 },
    });
    const [event, intents] = createFromEvent.mock.calls[0];
    expect(event).toMatchObject({ eventId: 'payment-succeeded-pi1' });
    expect(intents.map((intent) => intent.templateKey)).toEqual([
      'booking.new.property',
      'booking.confirmed.guest',
    ]);
    for (const intent of intents) {
      expect(getTemplateDefinition(intent.templateKey).channels).toEqual(['in_app', 'email']);
      const email = renderEmail(intent.templateKey, {
        locale: intent.recipient.locale,
        variables: intent.variables,
      });
      expect(email.html).not.toContain('undefined');
      expect(email.text).toContain('ABC');
    }
    expect(intents[1]).toMatchObject({
      variables: { amount: 125, currency: 'USD' },
      emailDeduplicationKey: 'email:booking-confirmation:ABC:guest@example.test',
    });
  });

  it('suppresses delayed success after cancellation and failure after payment success', async () => {
    lookups.getBookingContext.mockResolvedValue({ ...booking, status: 'cancelled' });
    await expect(
      handleDomainEvent({
        event_key: 's',
        event_type: 'payment.succeeded',
        payload: { bookingId: 'b1' },
      })
    ).resolves.toMatchObject({ skipped: true });
    lookups.getBookingContext.mockResolvedValue(booking);
    await expect(
      handleDomainEvent({
        event_key: 'f',
        event_type: 'payment.failed',
        payload: { bookingId: 'b1' },
      })
    ).resolves.toMatchObject({ skipped: true });
    expect(createFromEvent).not.toHaveBeenCalled();
  });

  it('creates failure email and inbox from one payable failure occurrence', async () => {
    lookups.getBookingContext.mockResolvedValue({ ...booking, status: 'pending_payment' });
    await handleDomainEvent({
      event_key: 'payment-failed-pi1',
      event_type: 'payment.failed',
      payload: { bookingId: 'b1', paymentIntentId: 'pi1', reason: 'Card declined' },
    });
    const intents = createFromEvent.mock.calls[0][1];
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({
      templateKey: 'payment.failed.guest',
      deduplicationKey: 'payment-failed:pi1:guest',
    });
    expect(getTemplateDefinition(intents[0].templateKey).channels).toEqual(['in_app', 'email']);
    expect(renderEmail(intents[0].templateKey, { variables: intents[0].variables }).text).toContain(
      'Card declined'
    );
  });

  it('does not rescale local refunds/payouts and preserves cutover deduplication keys', async () => {
    await handleDomainEvent({
      event_key: 'admin-refund-r1-refund-created',
      event_type: 'payment.refund_succeeded',
      payload: {
        refundId: 'r1',
        buyerId: 'guest',
        amount: 12.5,
        currency: 'USD',
        bookingCode: 'ABC',
      },
    });
    expect(createFromEvent.mock.calls[0][1][0]).toMatchObject({
      variables: { amount: 12.5 },
      deduplicationKey: 'refund-created:ABC:admin-refund-r1-refund-created',
    });
    await handleDomainEvent({
      event_key: 'payout:p1:failed',
      event_type: 'payout.failed',
      payload: { hotelId: 'h1', payoutId: 'p1', status: 'failed', amount: 90.5 },
    });
    expect(createFromEvent.mock.calls[1][1][0]).toMatchObject({
      variables: { amount: 90.5 },
      deduplicationKey: 'payout:p1:failed:owner',
    });
  });

  it('creates owner intents for pay-at-property/manual bookings and skips the actor', async () => {
    lookups.resolveHotelRecipients.mockResolvedValue(['owner', 'actor']);

    await handleDomainEvent({
      event_key: 'booking-created-b1',
      event_type: 'booking.created',
      payload: {
        bookingId: 'b1',
        hotelId: 'h1',
        actorUserId: 'actor',
        buyerName: 'Kim Guest',
        numberOfGuests: 2,
      },
    });

    const intents = createFromEvent.mock.calls.at(-1)[1];
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({
      templateKey: 'booking.new.property',
      recipient: expect.objectContaining({ userId: 'owner' }),
      variables: {
        bookingCode: 'ABC',
        bookingId: 'b1',
        guestName: 'Kim Guest',
        numberOfGuests: 2,
      },
      deduplicationKey: 'booking-created:b1:owner',
    });
    expect(getTemplateDefinition(intents[0].templateKey).channels).toEqual(['in_app', 'email']);
  });
});
