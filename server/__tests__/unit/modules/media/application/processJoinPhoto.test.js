jest.mock('@config/logger.config', () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn() }));
jest.mock('@modules/media/infrastructure/image.repository', () => ({
  findById: jest.fn(),
}));
jest.mock('@modules/media/application/image-processing.service', () => ({
  inspect: jest.fn(),
  toAvif: jest.fn(),
  avifMetadata: jest.fn(),
}));
jest.mock('@modules/media/infrastructure/image-processing.repository', () => ({
  activateJoinPhoto: jest.fn(),
}));
jest.mock('@modules/media/infrastructure/media.storage', () => ({
  getObjectBuffer: jest.fn(),
  putObject: jest.fn(),
  removeObject: jest.fn(),
}));

const imageRepository = require('@modules/media/infrastructure/image.repository');
const imageProcessing = require('@modules/media/application/image-processing.service');
const imageProcessingRepository = require('@modules/media/infrastructure/image-processing.repository');
const mediaStorage = require('@modules/media/infrastructure/media.storage');
const { processJoinPhoto, finalAvifKey } = require('@modules/media/application/processJoinPhoto');

const image = {
  id: 'image-1',
  entity_type: 'room',
  entity_id: 'room-1',
  bucket_name: 'uploads',
  object_key: 'hotels/hotel-1/rooms/room-1/image-1.jpg',
  mime_type: 'image/jpeg',
  status: 'processing',
  is_primary: true,
};

describe('processJoinPhoto', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    imageRepository.findById.mockResolvedValue(image);
    imageProcessing.inspect.mockResolvedValue({ format: 'jpeg', width: 1200, height: 800 });
    imageProcessing.toAvif.mockResolvedValue(Buffer.from('avif'));
    imageProcessing.avifMetadata.mockResolvedValue({ width: 1200, height: 800 });
    mediaStorage.getObjectBuffer.mockResolvedValue(Buffer.from('original'));
    mediaStorage.putObject.mockResolvedValue({ size: 500 });
    mediaStorage.removeObject.mockResolvedValue(undefined);
    imageProcessingRepository.activateJoinPhoto.mockResolvedValue(1);
  });

  it('converts the staging object and activates the final AVIF key', async () => {
    const result = await processJoinPhoto('image-1');

    expect(mediaStorage.putObject).toHaveBeenCalledWith(
      'hotels/hotel-1/rooms/room-1/image-1.avif',
      expect.any(Buffer),
      'image/avif'
    );
    expect(imageProcessingRepository.activateJoinPhoto).toHaveBeenCalledWith('image-1', {
      objectKey: 'hotels/hotel-1/rooms/room-1/image-1.avif',
      fileSize: 500,
      width: 1200,
      height: 800,
      makePrimary: true,
      entityType: 'room',
      entityId: 'room-1',
    });
    expect(mediaStorage.removeObject).toHaveBeenCalledWith(
      'hotels/hotel-1/rooms/room-1/image-1.jpg'
    );
    expect(result).toMatchObject({ status: 'active' });
  });

  it('skips an already active AVIF join photo', async () => {
    imageRepository.findById.mockResolvedValueOnce({
      ...image,
      status: 'active',
      mime_type: 'image/avif',
    });

    await expect(processJoinPhoto('image-1')).resolves.toMatchObject({
      status: 'skipped',
      reason: 'already-active',
    });
    expect(mediaStorage.putObject).not.toHaveBeenCalled();
  });

  it('skips missing/deleted rows', async () => {
    imageRepository.findById.mockResolvedValueOnce(null);
    await expect(processJoinPhoto('missing')).resolves.toMatchObject({ status: 'skipped' });

    imageRepository.findById.mockResolvedValueOnce({ ...image, status: 'deleted' });
    await expect(processJoinPhoto('image-1')).resolves.toMatchObject({ status: 'skipped' });
  });

  it('removes the final object when activation is rejected by a concurrent delete', async () => {
    imageProcessingRepository.activateJoinPhoto.mockResolvedValueOnce(0);

    await expect(processJoinPhoto('image-1')).resolves.toMatchObject({
      status: 'skipped',
      reason: 'deleted',
    });
    expect(mediaStorage.removeObject).toHaveBeenCalledWith(
      'hotels/hotel-1/rooms/room-1/image-1.avif'
    );
  });

  it('derives the final key from the staging extension', () => {
    expect(finalAvifKey('a/b/c.png')).toBe('a/b/c.avif');
    expect(finalAvifKey('a/b/c.avif')).toBe('a/b/c.avif');
  });
});
