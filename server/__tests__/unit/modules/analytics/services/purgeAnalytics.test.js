jest.mock('@platform/logging', () => ({ info: jest.fn() }));
jest.mock('@modules/analytics/repositories/analytics-ingestion.repository', () => ({
  purgeSearchLogsBefore: jest.fn(),
  purgeHotelViewEventsBefore: jest.fn(),
}));
const { purgeTable, purgeAnalytics } = require('@modules/analytics/services/purgeAnalytics');
const repository = require('@modules/analytics/repositories/analytics-ingestion.repository');

const policy = { batchSize: 10, maxBatches: 3, maxDurationMs: 100, batchDelayMs: 5 };

it('bounds an endless backlog by batch count and spaces out deletes', async () => {
  const remove = jest.fn().mockResolvedValue(10);
  const sleep = jest.fn().mockResolvedValue();
  const result = await purgeTable(remove, new Date(), { ...policy, clock: () => 0, sleep });
  expect(result).toEqual({ deleted: 30, batches: 3, moreMayRemain: true });
  expect(remove).toHaveBeenCalledTimes(3);
  expect(sleep).toHaveBeenCalledTimes(2);
});

it('stops on the first partial batch without delaying', async () => {
  const remove = jest.fn().mockResolvedValue(2);
  const sleep = jest.fn();
  await expect(purgeTable(remove, new Date(), { ...policy, sleep })).resolves.toEqual({
    deleted: 2,
    batches: 1,
    moreMayRemain: false,
  });
  expect(sleep).not.toHaveBeenCalled();
});

it('does not start another query after its time budget expires', async () => {
  let time = 0;
  const remove = jest.fn(async () => {
    time += 101;
    return 10;
  });
  await expect(
    purgeTable(remove, new Date(), { ...policy, clock: () => time, batchDelayMs: 0 })
  ).resolves.toEqual({ deleted: 10, batches: 1, moreMayRemain: true });
  expect(remove).toHaveBeenCalledTimes(1);
});

it('propagates a failed deletion for the queue retry instead of reporting completion', async () => {
  await expect(
    purgeTable(jest.fn().mockRejectedValue(new Error('lock wait')), new Date(), policy)
  ).rejects.toThrow('lock wait');
});

it('uses the correct retention cutoffs and processes both tables', async () => {
  repository.purgeSearchLogsBefore.mockResolvedValue(0);
  repository.purgeHotelViewEventsBefore.mockResolvedValue(0);
  const now = new Date('2026-12-13T00:00:00Z');
  await purgeAnalytics({ now });
  expect(repository.purgeSearchLogsBefore).toHaveBeenCalledWith(
    new Date(now.getTime() - 730 * 86400000),
    1000
  );
  expect(repository.purgeHotelViewEventsBefore).toHaveBeenCalledWith(
    new Date(now.getTime() - 90 * 86400000),
    1000
  );
});
