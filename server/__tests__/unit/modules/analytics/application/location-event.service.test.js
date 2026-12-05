jest.mock('@config/logger.config', () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn() }));
jest.mock('@modules/analytics/infrastructure/metrics', () => ({
  recordLocationEvent: jest.fn(),
  recordDirectionsClick: jest.fn(),
}));

const logger = require('@config/logger.config');
const { recordLocationEvent } = require('@modules/analytics/infrastructure/metrics');
const { publishLocationEvent } = require('@modules/analytics/application/location-event.service');

describe('location event service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('records a valid geolocation funnel event as a log and counter', async () => {
    const result = await publishLocationEvent({
      event: 'denied',
      source: 'browser',
      errorCode: 'denied',
      userId: 'user-1',
    });

    expect(result.eventId).toBeTruthy();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: result.eventId,
        event: 'denied',
        source: 'browser',
        errorCode: 'denied',
        userId: 'user-1',
      }),
      'analytics.location'
    );
    expect(recordLocationEvent).toHaveBeenCalledWith('denied', 'browser', 'accepted');
  });

  it('ignores unknown events', async () => {
    await expect(publishLocationEvent({ event: 'nope' })).resolves.toBeNull();
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('never breaks the request when recording fails', async () => {
    logger.info.mockImplementationOnce(() => {
      throw new Error('logger down');
    });

    await expect(publishLocationEvent({ event: 'granted' })).resolves.toBeNull();
    expect(recordLocationEvent).toHaveBeenCalledWith('granted', 'browser', 'failed');
  });
});
