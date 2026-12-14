const { minioClient } = require('../../../../platform/storage/client');
const {
  isTransientStorageError,
  putObject,
  withStorageRetry,
} = require('../../../../seeders/media/minio-objects');

const transientError = () => Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });

afterEach(() => {
  jest.restoreAllMocks();
});

it('classifies transient object-storage errors', () => {
  expect(isTransientStorageError(transientError())).toBe(true);
  expect(isTransientStorageError({ statusCode: 503 })).toBe(true);
  expect(isTransientStorageError(new Error('NoSuchKey'))).toBe(false);
  expect(isTransientStorageError({ code: 'AccessDenied' })).toBe(false);
});

it('retries transient storage failures with backoff', async () => {
  const sleep = jest.fn().mockResolvedValue(undefined);
  const task = jest
    .fn()
    .mockRejectedValueOnce(transientError())
    .mockRejectedValueOnce({ statusCode: 500 })
    .mockResolvedValue('ok');

  await expect(withStorageRetry(task, { baseDelayMs: 10, sleep })).resolves.toBe('ok');
  expect(task).toHaveBeenCalledTimes(3);
  expect(sleep).toHaveBeenNthCalledWith(1, 10);
  expect(sleep).toHaveBeenNthCalledWith(2, 20);
});

it('does not retry non-transient storage failures', async () => {
  const sleep = jest.fn();
  const task = jest.fn().mockRejectedValue({ code: 'AccessDenied' });

  await expect(withStorageRetry(task, { sleep })).rejects.toEqual({ code: 'AccessDenied' });
  expect(task).toHaveBeenCalledTimes(1);
  expect(sleep).not.toHaveBeenCalled();
});

it('retries putObject after an R2 connection reset', async () => {
  const spy = jest
    .spyOn(minioClient, 'putObject')
    .mockRejectedValueOnce(transientError())
    .mockResolvedValueOnce({ etag: 'abc' });

  const buffer = Buffer.from('image');
  await expect(
    putObject('hotel/1/a.avif', buffer, 'image/avif', { baseDelayMs: 1 })
  ).resolves.toEqual({
    objectKey: 'hotel/1/a.avif',
    size: buffer.length,
  });
  expect(spy).toHaveBeenCalledTimes(2);
});

it('parses the --resume CLI flag', () => {
  const { parseArgs } = require('../../../../seeders/images');
  expect(parseArgs(['--rooms-only', '--resume'])).toMatchObject({
    entityTypes: ['room'],
    resume: true,
  });
});
