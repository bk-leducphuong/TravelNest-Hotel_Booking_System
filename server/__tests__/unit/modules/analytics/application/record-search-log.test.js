jest.mock('@config/logger.config', () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn() }));
jest.mock('@modules/analytics/application/analytics-ingestion.buffer', () => ({
  bufferSearchLog: jest.fn(),
}));

const { bufferSearchLog } = require('@modules/analytics/application/analytics-ingestion.buffer');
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
    bufferSearchLog.mockReturnValue(undefined);
  });

  it('buffers a mapped row with the generated event id', async () => {
    const result = await recordSearchLog({ searchData, userId: 'user-1' });

    expect(result.eventId).toBeTruthy();
    expect(bufferSearchLog).toHaveBeenCalledWith(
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

    expect(bufferSearchLog).toHaveBeenCalledWith(expect.objectContaining({ radius: null }));
  });

  it('returns null when buffering throws', async () => {
    bufferSearchLog.mockImplementationOnce(() => {
      throw new Error('buffer down');
    });

    await expect(recordSearchLog({ searchData })).resolves.toBeNull();
  });
});
