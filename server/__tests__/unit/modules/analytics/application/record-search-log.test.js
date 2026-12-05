jest.mock('@config/logger.config', () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn() }));
jest.mock('@modules/analytics/infrastructure/analytics-ingestion.repository', () => ({
  insertSearchLog: jest.fn().mockResolvedValue(undefined),
}));

const {
  insertSearchLog,
} = require('@modules/analytics/infrastructure/analytics-ingestion.repository');
const { recordSearchLog } = require('@modules/analytics/application/record-search-log');

const searchData = {
  destinationId: 'dest-1',
  destinationType: 'city',
  checkIn: '2026-11-10',
  checkOut: '2026-11-13',
  adults: 2,
  children: 0,
  rooms: 1,
};

describe('recordSearchLog', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    insertSearchLog.mockResolvedValue(undefined);
  });

  it('inserts a mapped row with the generated event id', async () => {
    const result = await recordSearchLog({ searchData, userId: 'user-1' });

    expect(result.eventId).toBeTruthy();
    expect(insertSearchLog).toHaveBeenCalledWith(
      expect.objectContaining({
        search_id: result.eventId,
        user_id: 'user-1',
        destination_id: 'dest-1',
        destination_type: 'city',
        check_in_date: new Date('2026-11-10T00:00:00Z'),
        check_out_date: new Date('2026-11-13T00:00:00Z'),
        nights: 3,
        adults: 2,
        children: 0,
        rooms: 1,
        is_deleted: false,
      })
    );
  });

  it('clamps non-positive radius to null', async () => {
    await recordSearchLog({ searchData: { ...searchData, radius: -5 } });

    expect(insertSearchLog).toHaveBeenCalledWith(expect.objectContaining({ radius: null }));
  });

  it('returns null when the insert fails', async () => {
    insertSearchLog.mockRejectedValueOnce(new Error('db down'));

    await expect(recordSearchLog({ searchData })).resolves.toBeNull();
  });
});
