jest.mock('@platform/logging', () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn() }));
jest.mock('@modules/analytics/jobs/analytics-ingestion.queue', () => ({
  enqueueIngestionBatch: jest.fn().mockResolvedValue(undefined),
}));

const { enqueueIngestionBatch } = require('@modules/analytics/jobs/analytics-ingestion.queue');
const {
  BATCH_SIZE,
  bufferHotelViewEvent,
  bufferSearchLog,
  flushIngestionBuffer,
  pendingCount,
} = require('@modules/analytics/services/analytics-ingestion.buffer');

describe('analytics ingestion buffer', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    enqueueIngestionBatch.mockResolvedValue(undefined);
    await flushIngestionBuffer();
  });

  it('enqueues both kinds in one batch and clears the buffer', async () => {
    bufferSearchLog({ search_id: 's1' });
    bufferSearchLog({ search_id: 's2' });
    bufferHotelViewEvent({ event_id: 'v1' });

    expect(pendingCount()).toBe(3);
    await flushIngestionBuffer();

    expect(enqueueIngestionBatch).toHaveBeenCalledTimes(1);
    expect(enqueueIngestionBatch).toHaveBeenCalledWith({
      searchLogs: [{ search_id: 's1' }, { search_id: 's2' }],
      viewEvents: [{ event_id: 'v1' }],
    });
    expect(pendingCount()).toBe(0);
  });

  it('flushes automatically once the batch size is reached', async () => {
    for (let index = 0; index < BATCH_SIZE; index += 1) {
      bufferSearchLog({ search_id: `s${index}` });
    }
    await flushIngestionBuffer();

    expect(enqueueIngestionBatch).toHaveBeenCalledTimes(1);
    const batch = enqueueIngestionBatch.mock.calls[0][0];
    expect(batch.searchLogs).toHaveLength(BATCH_SIZE);
    expect(batch.viewEvents).toHaveLength(0);
  });

  it('does nothing when the buffer is empty', async () => {
    await flushIngestionBuffer();
    expect(enqueueIngestionBatch).not.toHaveBeenCalled();
  });

  it('swallows enqueue failures so analytics cannot fail a request', async () => {
    enqueueIngestionBatch.mockRejectedValueOnce(new Error('redis down'));

    bufferSearchLog({ search_id: 's1' });
    await expect(flushIngestionBuffer()).resolves.toBeUndefined();
    expect(pendingCount()).toBe(0);
  });
});

it('can disable ingestion for a declared diagnostic ablation without affecting requests', async () => {
  const previous = process.env.ANALYTICS_INGESTION_ENABLED;
  try {
    process.env.ANALYTICS_INGESTION_ENABLED = 'false';
    const calls = enqueueIngestionBatch.mock.calls.length;
    bufferSearchLog({ search_id: 'diagnostic' });
    bufferHotelViewEvent({ event_id: 'diagnostic' });
    await flushIngestionBuffer();
    expect(enqueueIngestionBatch.mock.calls.length).toBe(calls);
    expect(pendingCount()).toBe(0);
  } finally {
    if (previous === undefined) delete process.env.ANALYTICS_INGESTION_ENABLED;
    else process.env.ANALYTICS_INGESTION_ENABLED = previous;
  }
});
