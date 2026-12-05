jest.mock('@config/logger.config', () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn() }));
jest.mock('@platform/database', () => ({
  sequelize: {
    transaction: jest.fn(async (callback) => callback('txn')),
  },
}));
jest.mock('@modules/media/infrastructure/image.repository', () => ({
  createImage: jest.fn(),
  findById: jest.fn(),
  setPrimaryImage: jest.fn(),
  softDeleteImage: jest.fn(),
}));
jest.mock('@modules/media/infrastructure/image-processing.repository', () => ({
  clearOtherPrimaries: jest.fn(),
  clearProcessingPrimaries: jest.fn(),
  findByEntityWithVariants: jest.fn(),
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
  enqueueImageProcessing: jest.fn(),
  enqueueJoinPhotoProcessing: jest.fn(),
}));

const { sequelize } = require('@platform/database');
const imageRepository = require('@modules/media/infrastructure/image.repository');
const imageProcessingRepository = require('@modules/media/infrastructure/image-processing.repository');
const imageProcessing = require('@modules/media/application/image-processing.service');
const mediaStorage = require('@modules/media/infrastructure/media.storage');
const mediaJobs = require('@modules/media/jobs');
const imageService = require('@modules/media/application/image.service');

function file(overrides = {}) {
  return {
    buffer: Buffer.from('image-bytes'),
    originalname: 'photo.jpeg',
    mimetype: 'image/jpeg',
    ...overrides,
  };
}

describe('media image service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    imageProcessing.inspect.mockResolvedValue({ format: 'jpeg', width: 1600, height: 1200 });
    imageProcessing.toAvif.mockResolvedValue(Buffer.from('avif-bytes'));
    imageProcessing.avifMetadata.mockResolvedValue({ width: 1600, height: 1200 });
    imageProcessing.extensionFor.mockImplementation((format) =>
      format === 'jpeg' ? 'jpg' : format
    );
    imageProcessing.mimeTypeFor.mockImplementation((format) => `image/${format}`);
    sequelize.transaction.mockImplementation(async (callback) => callback('txn'));
    mediaStorage.putObject.mockResolvedValue({ size: 1234, etag: 'etag' });
    mediaStorage.publicUrl.mockImplementation(async (key) => `https://media.example.com/${key}`);
    mediaJobs.enqueueImageProcessing.mockResolvedValue({ id: 'job' });
    mediaJobs.enqueueJoinPhotoProcessing.mockResolvedValue({ id: 'join-job' });
    imageRepository.createImage.mockResolvedValue({});
    imageProcessingRepository.clearProcessingPrimaries.mockResolvedValue(undefined);
  });

  it('uploads the original, inserts a processing row and enqueues processing', async () => {
    const result = await imageService.uploadImage('hotel', 'hotel-1', file(), true);

    expect(result).toMatchObject({
      entityType: 'hotel',
      entityId: 'hotel-1',
      originalFilename: 'photo.jpeg',
      fileSize: 1234,
      mimeType: 'image/jpeg',
      isPrimary: true,
      status: 'processing',
    });
    expect(mediaStorage.putObject).toHaveBeenCalledWith(
      expect.stringMatching(/^hotel\/hotel-1\/[0-9a-f-]+\.jpg$/),
      expect.any(Buffer),
      'image/jpeg'
    );
    expect(imageRepository.createImage).toHaveBeenCalledWith(
      expect.objectContaining({
        id: result.id,
        status: 'processing',
        isPrimary: true,
        width: 1600,
        height: 1200,
      }),
      { transaction: 'txn' }
    );
    expect(imageProcessingRepository.clearProcessingPrimaries).toHaveBeenCalledWith(
      'hotel',
      'hotel-1',
      { transaction: 'txn' }
    );
    expect(mediaJobs.enqueueImageProcessing).toHaveBeenCalledWith(result.id);
  });

  it('still returns success when enqueueing fails', async () => {
    mediaJobs.enqueueImageProcessing.mockRejectedValueOnce(new Error('redis down'));

    await expect(imageService.uploadImage('hotel', 'hotel-1', file())).resolves.toMatchObject({
      status: 'processing',
    });
  });

  it('rejects unsupported entity types', async () => {
    await expect(imageService.uploadImage('planet', 'id-1', file())).rejects.toMatchObject({
      statusCode: 400,
      code: 'INVALID_ENTITY_TYPE',
    });
  });

  it('maps active images and variants to the Go response shape', async () => {
    imageProcessingRepository.findByEntityWithVariants.mockResolvedValue([
      {
        id: 'image-1',
        original_filename: 'photo.jpeg',
        file_size: '1234',
        mime_type: 'image/jpeg',
        width: 1600,
        height: 1200,
        is_primary: true,
        display_order: 0,
        status: 'active',
        uploaded_at: new Date('2026-01-01T00:00:00Z'),
        object_key: 'hotel/hotel-1/image-1.jpg',
        image_variants: [
          {
            variant_type: 'medium_webp',
            object_key: 'hotel/hotel-1/image-1_medium.webp',
            width: 800,
            height: 600,
            file_size: '999',
          },
        ],
      },
    ]);

    await expect(imageService.getImages('hotel', 'hotel-1')).resolves.toEqual([
      expect.objectContaining({
        id: 'image-1',
        fileSize: 1234,
        isPrimary: true,
        url: 'hotel/hotel-1/image-1.jpg',
        variants: {
          medium_webp: {
            url: 'hotel/hotel-1/image-1_medium.webp',
            width: 800,
            height: 600,
            fileSize: 999,
          },
        },
      }),
    ]);
  });

  it('keeps the delete error codes', async () => {
    imageRepository.findById.mockResolvedValueOnce(null);

    await expect(imageService.deleteImage('missing')).rejects.toMatchObject({
      statusCode: 404,
      code: 'IMAGE_NOT_FOUND',
    });

    imageRepository.findById.mockResolvedValueOnce({ id: 'image-1', status: 'deleted' });

    await expect(imageService.deleteImage('image-1')).rejects.toMatchObject({
      statusCode: 400,
      code: 'IMAGE_ALREADY_DELETED',
    });
  });

  it('rejects setting a primary image from another entity or while processing', async () => {
    imageRepository.findById.mockResolvedValueOnce({
      id: 'image-1',
      entity_type: 'room',
      entity_id: 'room-1',
      status: 'active',
    });

    await expect(imageService.setPrimaryImage('hotel', 'hotel-1', 'image-1')).rejects.toMatchObject(
      { statusCode: 403, code: 'IMAGE_NOT_BELONGS_TO_ENTITY' }
    );

    imageRepository.findById.mockResolvedValueOnce({
      id: 'image-1',
      entity_type: 'hotel',
      entity_id: 'hotel-1',
      status: 'processing',
    });

    await expect(imageService.setPrimaryImage('hotel', 'hotel-1', 'image-1')).rejects.toMatchObject(
      { statusCode: 400, code: 'INVALID_IMAGE_STATUS' }
    );
  });

  it('stores join originals as processing room rows and enqueues worker AVIF conversion', async () => {
    const result = await imageService.uploadJoinPhotos({
      hotelId: 'hotel-1',
      roomId: 'room-1',
      files: [file({ originalname: 'a.jpeg' }), file({ originalname: 'b.jpeg' })],
    });

    expect(result).toMatchObject({ count: 2, status: 'processing' });
    expect(result.imageIds).toHaveLength(2);
    expect(result.imageUrls).toEqual([
      expect.stringMatching(
        /^https:\/\/media\.example\.com\/hotels\/hotel-1\/rooms\/room-1\/.+\.avif$/
      ),
      expect.stringMatching(
        /^https:\/\/media\.example\.com\/hotels\/hotel-1\/rooms\/room-1\/.+\.avif$/
      ),
    ]);
    expect(mediaStorage.putObject).toHaveBeenCalledWith(
      expect.stringMatching(/^hotels\/hotel-1\/rooms\/room-1\/.+\.jpg$/),
      expect.any(Buffer),
      'image/jpeg'
    );
    expect(imageRepository.createImage).toHaveBeenCalledTimes(2);
    expect(imageProcessingRepository.clearProcessingPrimaries).toHaveBeenCalledWith(
      'room',
      'room-1',
      { transaction: 'txn' }
    );
    expect(imageRepository.createImage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        entityType: 'room',
        entityId: 'room-1',
        isPrimary: true,
        status: 'processing',
        mimeType: 'image/jpeg',
      }),
      { transaction: 'txn' }
    );
    expect(imageRepository.createImage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ isPrimary: false, displayOrder: 1 }),
      { transaction: 'txn' }
    );
    expect(mediaJobs.enqueueJoinPhotoProcessing).toHaveBeenCalledTimes(2);
    expect(mediaJobs.enqueueJoinPhotoProcessing).toHaveBeenNthCalledWith(1, result.imageIds[0]);
  });

  it('removes uploaded objects when the row write fails', async () => {
    imageRepository.createImage.mockRejectedValueOnce(new Error('db down'));

    await expect(
      imageService.uploadJoinPhotos({
        hotelId: 'hotel-1',
        roomId: 'room-1',
        files: [file()],
      })
    ).rejects.toMatchObject({ statusCode: 500, code: 'IMAGE_PROCESSING_FAILED' });

    expect(mediaStorage.removeObject).toHaveBeenCalledWith(
      expect.stringMatching(/^hotels\/hotel-1\/rooms\/room-1\//)
    );
  });
});
