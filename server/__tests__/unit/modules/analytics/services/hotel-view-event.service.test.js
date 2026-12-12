jest.mock('@platform/logging', () => ({
  error: jest.fn(),
  warn: jest.fn(),
  info: jest.fn(),
  debug: jest.fn(),
}));
jest.mock('@platform/redis', () => ({
  set: jest.fn(),
}));
jest.mock('@modules/analytics/services/analytics-ingestion.buffer', () => ({
  bufferHotelViewEvent: jest.fn(),
}));

const redisClient = require('@platform/redis');
const { bufferHotelViewEvent } = require('@modules/analytics/services/analytics-ingestion.buffer');
const hotelViewEvents = require('@modules/analytics/services/hotel-view-event.service');

describe('hotel view event service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    redisClient.set.mockResolvedValue('OK');
  });

  it('buffers a deduplicated view event', async () => {
    const result = await hotelViewEvents.publishHotelViewEvent({
      hotelId: 'hotel-1',
      userId: 'user-1',
      sessionId: 'session-1',
      ipAddress: '203.0.113.10',
      userAgent: 'jest',
    });

    expect(result.eventId).toBeTruthy();
    expect(redisClient.set).toHaveBeenCalledWith(
      'view:user-1:hotel-1',
      '1',
      expect.objectContaining({ NX: true })
    );
    expect(bufferHotelViewEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event_id: result.eventId,
        hotel_id: 'hotel-1',
        user_id: 'user-1',
        session_id: 'session-1',
        ip_address: '203.0.113.10',
        user_agent: 'jest',
      })
    );
  });

  it('skips the event when the Redis dedup window is warm', async () => {
    redisClient.set.mockResolvedValueOnce(null);

    await expect(
      hotelViewEvents.publishHotelViewEvent({ hotelId: 'hotel-1', userId: 'user-1' })
    ).resolves.toBeNull();
    expect(bufferHotelViewEvent).not.toHaveBeenCalled();
  });

  it('returns null when buffering throws', async () => {
    bufferHotelViewEvent.mockImplementationOnce(() => {
      throw new Error('buffer down');
    });

    await expect(
      hotelViewEvents.publishHotelViewEvent({ hotelId: 'hotel-1', userId: 'user-1' })
    ).resolves.toBeNull();
  });
});
