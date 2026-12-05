jest.mock('@config/logger.config', () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn() }));
jest.mock('@modules/analytics/infrastructure/metrics', () => ({
  recordLocationEvent: jest.fn(),
  recordDirectionsClick: jest.fn(),
}));

const logger = require('@config/logger.config');
const { recordDirectionsClick } = require('@modules/analytics/infrastructure/metrics');
const {
  publishDirectionsClick,
} = require('@modules/analytics/application/directions-event.service');

describe('directions event service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('records an accepted click without coordinates', async () => {
    const result = await publishDirectionsClick({
      hotelId: 'hotel-1',
      mode: 'driving',
      source: 'gps',
      userId: 'user-1',
    });

    expect(result.eventId).toBeTruthy();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: result.eventId,
        hotelId: 'hotel-1',
        mode: 'driving',
        source: 'gps',
      }),
      'analytics.directions'
    );
    expect(recordDirectionsClick).toHaveBeenCalledWith('driving', 'gps', 'accepted');
  });

  it('normalizes unknown modes and sources', async () => {
    await publishDirectionsClick({ hotelId: 'hotel-1', mode: 'flying', source: 'carrier-pigeon' });

    expect(recordDirectionsClick).toHaveBeenCalledWith('walking', 'none', 'accepted');
  });

  it('ignores a missing hotel id', async () => {
    await expect(publishDirectionsClick({})).resolves.toBeNull();
    expect(logger.info).not.toHaveBeenCalled();
  });
});
