jest.mock('@config/logger.config', () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn() }));
jest.mock('@modules/analytics', () => ({
  recordSearchLog: jest.fn().mockResolvedValue({ eventId: 'event-1' }),
}));

const analyticsModule = require('@modules/analytics');
const { saveSearchLog } = require('@modules/search/application/saveSearchLog');

const searchData = {
  destinationId: 'dest-1',
  destinationType: 'city',
  checkIn: '2026-11-10',
  checkOut: '2026-11-13',
  adults: 2,
  children: 0,
  rooms: 1,
};

describe('saveSearchLog', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    analyticsModule.recordSearchLog.mockResolvedValue({ eventId: 'event-1' });
  });

  it('rounds coordinates before handing the event to the analytics module', async () => {
    const result = await saveSearchLog(
      {
        ...searchData,
        latitude: 21.028511,
        longitude: 105.804817,
        radius: 5,
        locationSource: 'gps',
      },
      'user-1',
      { correlationId: 'corr-1' }
    );

    expect(result).toEqual({ eventId: 'event-1' });
    expect(analyticsModule.recordSearchLog).toHaveBeenCalledWith({
      searchData: expect.objectContaining({
        destinationId: 'dest-1',
        destinationType: 'city',
        latitude: 21.029,
        longitude: 105.805,
        radius: 5,
        checkIn: '2026-11-10',
        checkOut: '2026-11-13',
        adults: 2,
        children: 0,
        rooms: 1,
      }),
      userId: 'user-1',
      correlationId: 'corr-1',
    });
  });

  it('passes null coordinates through unchanged', async () => {
    await saveSearchLog({ ...searchData, latitude: null, longitude: null, radius: null });

    expect(analyticsModule.recordSearchLog).toHaveBeenCalledWith(
      expect.objectContaining({
        searchData: expect.objectContaining({ latitude: null, longitude: null, radius: null }),
      })
    );
  });

  it('returns null without throwing when ingestion fails', async () => {
    analyticsModule.recordSearchLog.mockResolvedValueOnce(null);

    await expect(saveSearchLog(searchData)).resolves.toBeNull();
  });
});
