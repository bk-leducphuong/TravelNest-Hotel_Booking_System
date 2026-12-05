jest.mock('@config/logger.config', () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn() }));
jest.mock('@platform/database', () => ({
  sequelize: {
    transaction: jest.fn(async (callback) => callback('txn')),
  },
}));
jest.mock('@modules/media/infrastructure/image.repository', () => ({
  createImage: jest.fn(),
  findById: jest.fn(),
}));
jest.mock('@modules/media/infrastructure/image-processing.repository', () => ({
  softDeleteAvatarsForUser: jest.fn(),
}));
jest.mock('@modules/media/application/image-processing.service', () => ({
  inspect: jest.fn(),
  toAvif: jest.fn(),
  avifMetadata: jest.fn(),
  extensionFor: jest.fn((format) => (format === 'jpeg' ? 'jpg' : format)),
  mimeTypeFor: jest.fn((format) => `image/${format}`),
}));
jest.mock('@modules/media/infrastructure/media.storage', () => ({
  bucketName: 'uploads',
  putObject: jest.fn(),
  getObjectBuffer: jest.fn(),
  removeObject: jest.fn(),
  publicUrl: jest.fn(),
}));
jest.mock('@modules/media/jobs', () => ({
  enqueueAvatarProcessing: jest.fn(),
}));

const { sequelize } = require('@platform/database');
const imageRepository = require('@modules/media/infrastructure/image.repository');
const imageProcessingRepository = require('@modules/media/infrastructure/image-processing.repository');
const imageProcessing = require('@modules/media/application/image-processing.service');
const mediaStorage = require('@modules/media/infrastructure/media.storage');
const mediaJobs = require('@modules/media/jobs');
const avatarService = require('@modules/media/application/avatar.service');

function file(overrides = {}) {
  return {
    buffer: Buffer.from('image-bytes'),
    originalname: 'avatar.jpeg',
    mimetype: 'image/jpeg',
    ...overrides,
  };
}

describe('avatar service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    imageProcessing.inspect.mockResolvedValue({ format: 'jpeg', width: 512, height: 512 });
    imageProcessing.extensionFor.mockImplementation((format) =>
      format === 'jpeg' ? 'jpg' : format
    );
    imageProcessing.mimeTypeFor.mockImplementation((format) => `image/${format}`);
    sequelize.transaction.mockImplementation(async (callback) => callback('txn'));
    mediaStorage.putObject.mockResolvedValue({ size: 1234 });
    mediaStorage.publicUrl.mockImplementation(async (key) => `https://media.example.com/${key}`);
    mediaJobs.enqueueAvatarProcessing.mockResolvedValue({ id: 'job' });
    imageProcessingRepository.softDeleteAvatarsForUser.mockResolvedValue(undefined);
    imageRepository.createImage.mockResolvedValue({});
  });

  it('queues avatars for worker AVIF conversion at the stable final key', async () => {
    const result = await avatarService.uploadAvatar('user-1', file());

    expect(mediaStorage.putObject).toHaveBeenCalledWith(
      expect.stringMatching(/^users\/avatars\/user-1-[0-9a-f-]+\.jpg$/),
      expect.any(Buffer),
      'image/jpeg'
    );
    expect(imageProcessingRepository.softDeleteAvatarsForUser).toHaveBeenCalledWith('user-1', {
      transaction: 'txn',
    });
    expect(imageRepository.createImage).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'user_avatar',
        entityId: 'user-1',
        status: 'processing',
        processingProfile: 'avatar_avif',
        mimeType: 'image/jpeg',
      }),
      { transaction: 'txn' }
    );
    expect(mediaJobs.enqueueAvatarProcessing).toHaveBeenCalledWith(result.imageId);
    expect(result).toMatchObject({
      objectKey: 'users/avatars/user-1.avif',
      profilePictureUrl: 'https://media.example.com/users/avatars/user-1.avif',
      status: 'processing',
    });
  });

  it('waits for the worker to activate the avatar row', async () => {
    imageRepository.findById
      .mockResolvedValueOnce({ id: 'image-1', status: 'processing' })
      .mockResolvedValueOnce({ id: 'image-1', status: 'active' });

    await expect(
      avatarService.waitForImageActive('image-1', { timeoutMs: 1000, pollMs: 1 })
    ).resolves.toMatchObject({ status: 'active' });
  });

  it('times out when the worker never activates the avatar', async () => {
    imageRepository.findById.mockResolvedValue({ id: 'image-1', status: 'processing' });

    await expect(
      avatarService.waitForImageActive('image-1', { timeoutMs: 5, pollMs: 1 })
    ).rejects.toMatchObject({ statusCode: 503, code: 'MEDIA_PROCESSING_TIMEOUT' });
  });
});
