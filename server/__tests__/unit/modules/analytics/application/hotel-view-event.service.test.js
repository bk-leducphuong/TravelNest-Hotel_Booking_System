jest.mock('@config/logger.config', () => ({
  error: jest.fn(),
  warn: jest.fn(),
  info: jest.fn(),
  debug: jest.fn(),
}));
jest.mock('@config/redis.config', () => ({
  set: jest.fn(),
}));
jest.mock('@modules/analytics/infrastructure/analytics-ingestion.repository', () => ({
  insertHotelViewEvent: jest.fn().mockResolvedValue(undefined),
}));

const redisClient = require('@config/redis.config');
const {
  insertHotelViewEvent,
} = require('@modules/analytics/infrastructure/analytics-ingestion.repository');
const hotelViewEvents = require('@modules/analytics/application/hotel-view-event.service');

describe('hotel view event service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    redisClient.set.mockResolvedValue('OK');
  });

  it('inserts a deduplicated view event', async () => {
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
    expect(insertHotelViewEvent).toHaveBeenCalledWith(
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

  it('skips the insert when the Redis dedup window is warm', async () => {
    redisClient.set.mockResolvedValueOnce(null);

    await expect(
      hotelViewEvents.publishHotelViewEvent({ hotelId: 'hotel-1', userId: 'user-1' })
    ).resolves.toBeNull();
    expect(insertHotelViewEvent).not.toHaveBeenCalled();
  });

  it('returns null when the insert fails', async () => {
    insertHotelViewEvent.mockRejectedValueOnce(new Error('db down'));

    await expect(
      hotelViewEvents.publishHotelViewEvent({ hotelId: 'hotel-1', userId: 'user-1' })
    ).resolves.toBeNull();
  });
});
