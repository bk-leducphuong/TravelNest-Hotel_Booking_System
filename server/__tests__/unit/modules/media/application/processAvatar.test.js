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
const { processAvatar } = require('@modules/media/application/processAvatar');

const image = {
  id: 'image-1',
  entity_type: 'user_avatar',
  entity_id: 'user-1',
  bucket_name: 'uploads',
  object_key: 'users/avatars/user-1-image-1.jpg',
  mime_type: 'image/jpeg',
  status: 'processing',
  is_primary: null,
};

describe('processAvatar', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    imageRepository.findById.mockResolvedValue(image);
    imageProcessing.inspect.mockResolvedValue({ format: 'jpeg', width: 512, height: 512 });
    imageProcessing.toAvif.mockResolvedValue(Buffer.from('avif'));
    imageProcessing.avifMetadata.mockResolvedValue({ width: 512, height: 512 });
    mediaStorage.getObjectBuffer.mockResolvedValue(Buffer.from('original'));
    mediaStorage.putObject.mockResolvedValue({ size: 250 });
    mediaStorage.removeObject.mockResolvedValue(undefined);
    imageProcessingRepository.activateJoinPhoto.mockResolvedValue(1);
  });

  it('writes the stable user avatar key and activates the row', async () => {
    const result = await processAvatar('image-1');

    expect(mediaStorage.putObject).toHaveBeenCalledWith(
      'users/avatars/user-1.avif',
      expect.any(Buffer),
      'image/avif'
    );
    expect(imageProcessingRepository.activateJoinPhoto).toHaveBeenCalledWith('image-1', {
      objectKey: 'users/avatars/user-1.avif',
      fileSize: 250,
      width: 512,
      height: 512,
      makePrimary: false,
      entityType: 'user_avatar',
      entityId: 'user-1',
    });
    expect(mediaStorage.removeObject).toHaveBeenCalledWith('users/avatars/user-1-image-1.jpg');
    expect(result).toMatchObject({ status: 'active', objectKey: 'users/avatars/user-1.avif' });
  });

  it('skips missing/deleted/already active avatars', async () => {
    imageRepository.findById.mockResolvedValueOnce(null);
    await expect(processAvatar('missing')).resolves.toMatchObject({ status: 'skipped' });

    imageRepository.findById.mockResolvedValueOnce({ ...image, status: 'deleted' });
    await expect(processAvatar('image-1')).resolves.toMatchObject({ status: 'skipped' });

    imageRepository.findById.mockResolvedValueOnce({
      ...image,
      status: 'active',
      mime_type: 'image/avif',
    });
    await expect(processAvatar('image-1')).resolves.toMatchObject({
      status: 'skipped',
      reason: 'already-active',
    });
  });
});
