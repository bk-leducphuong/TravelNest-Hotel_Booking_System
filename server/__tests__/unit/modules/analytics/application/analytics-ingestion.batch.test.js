jest.mock('@config/logger.config', () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn() }));
jest.mock('@modules/analytics/infrastructure/analytics-ingestion.repository', () => ({
  insertSearchLogs: jest.fn().mockResolvedValue(1),
  insertHotelViewEvents: jest.fn().mockResolvedValue(1),
}));

const {
  insertHotelViewEvents,
  insertSearchLogs,
} = require('@modules/analytics/infrastructure/analytics-ingestion.repository');
const {
  processIngestionBatch,
} = require('@modules/analytics/application/analytics-ingestion.batch');

describe('processIngestionBatch', () => {
  beforeEach(() => jest.clearAllMocks());

  it('bulk-inserts each non-empty kind', async () => {
    const result = await processIngestionBatch({
      searchLogs: [{ search_id: 's1' }, { search_id: 's2' }],
      viewEvents: [{ event_id: 'v1' }],
    });

    expect(insertSearchLogs).toHaveBeenCalledWith([{ search_id: 's1' }, { search_id: 's2' }]);
    expect(insertHotelViewEvents).toHaveBeenCalledWith([{ event_id: 'v1' }]);
    expect(result).toEqual({ searchLogs: 2, viewEvents: 1 });
  });

  it('skips empty kinds', async () => {
    const result = await processIngestionBatch({ searchLogs: [], viewEvents: [] });

    expect(insertSearchLogs).not.toHaveBeenCalled();
    expect(insertHotelViewEvents).not.toHaveBeenCalled();
    expect(result).toEqual({ searchLogs: 0, viewEvents: 0 });
  });

  it('tolerates a malformed payload', async () => {
    const result = await processIngestionBatch({});

    expect(insertSearchLogs).not.toHaveBeenCalled();
    expect(result).toEqual({ searchLogs: 0, viewEvents: 0 });
  });
});
