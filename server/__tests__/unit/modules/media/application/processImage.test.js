jest.mock('@config/logger.config', () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn() }));
jest.mock('@modules/media/infrastructure/image.repository', () => ({
  findById: jest.fn(),
}));
jest.mock('@modules/media/infrastructure/image-processing.repository', () => ({
  findVariantByType: jest.fn(),
  createVariantIfMissing: jest.fn(),
  updateVariant: jest.fn(),
  markProcessed: jest.fn(),
}));
jest.mock('@modules/media/infrastructure/media.storage', () => ({
  getObjectBuffer: jest.fn(),
  putObject: jest.fn(),
}));
jest.mock('@modules/media/application/image-processing.service', () => ({
  inspect: jest.fn(),
  mediumWebp: jest.fn(),
}));

const imageRepository = require('@modules/media/infrastructure/image.repository');
const imageProcessingRepository = require('@modules/media/infrastructure/image-processing.repository');
const mediaStorage = require('@modules/media/infrastructure/media.storage');
const imageProcessing = require('@modules/media/application/image-processing.service');
const { processImage, variantKeyFor } = require('@modules/media/application/processImage');

const processingImage = {
  id: 'image-1',
  entity_type: 'hotel',
  entity_id: 'hotel-1',
  bucket_name: 'uploads',
  object_key: 'hotel/hotel-1/image-1.jpg',
  status: 'processing',
  width: 1600,
  height: 1200,
  is_primary: true,
};

describe('processImage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    imageRepository.findById.mockResolvedValue(processingImage);
    imageProcessingRepository.findVariantByType.mockResolvedValue(null);
    imageProcessingRepository.createVariantIfMissing.mockResolvedValue(1);
    imageProcessingRepository.updateVariant.mockResolvedValue(1);
    imageProcessingRepository.markProcessed.mockResolvedValue(1);
    mediaStorage.getObjectBuffer.mockResolvedValue(Buffer.from('original'));
    mediaStorage.putObject.mockResolvedValue({ size: 999 });
    imageProcessing.mediumWebp.mockResolvedValue({
      buffer: Buffer.from('webp'),
      width: 800,
      height: 600,
      mimeType: 'image/webp',
    });
  });

  it('generates and stores the medium_webp variant, then activates the image', async () => {
    const result = await processImage('image-1');

    expect(mediaStorage.getObjectBuffer).toHaveBeenCalledWith(
      'uploads',
      'hotel/hotel-1/image-1.jpg'
    );
    expect(mediaStorage.putObject).toHaveBeenCalledWith(
      'hotel/hotel-1/image-1_medium.webp',
      expect.any(Buffer),
      'image/webp'
    );
    expect(imageProcessingRepository.createVariantIfMissing).toHaveBeenCalledWith(
      expect.objectContaining({
        imageId: 'image-1',
        variantType: 'medium_webp',
        objectKey: 'hotel/hotel-1/image-1_medium.webp',
        width: 800,
        height: 600,
      })
    );
    expect(imageProcessingRepository.markProcessed).toHaveBeenCalledWith('image-1', {
      width: 1600,
      height: 1200,
      makePrimary: true,
      entityType: 'hotel',
      entityId: 'hotel-1',
    });
    expect(result.status).toBe('active');
  });

  it('is idempotent for an active image with a variant', async () => {
    imageRepository.findById.mockResolvedValueOnce({ ...processingImage, status: 'active' });
    imageProcessingRepository.findVariantByType.mockResolvedValueOnce({ id: 'variant-1' });

    await expect(processImage('image-1')).resolves.toMatchObject({
      status: 'skipped',
      reason: 'already-active',
    });
    expect(mediaStorage.putObject).not.toHaveBeenCalled();
  });

  it('reprocesses an active image when forced and refreshes the variant metadata', async () => {
    imageRepository.findById.mockResolvedValueOnce({ ...processingImage, status: 'active' });
    imageProcessingRepository.findVariantByType.mockResolvedValueOnce({ id: 'variant-1' });

    await expect(processImage('image-1', { force: true })).resolves.toMatchObject({
      status: 'active',
    });
    expect(mediaStorage.putObject).toHaveBeenCalled();
    expect(imageProcessingRepository.updateVariant).toHaveBeenCalledWith(
      expect.objectContaining({
        imageId: 'image-1',
        variantType: 'medium_webp',
        fileSize: 999,
        width: 800,
        height: 600,
      })
    );
    expect(imageProcessingRepository.createVariantIfMissing).not.toHaveBeenCalled();
  });

  it('does not resurrect an image deleted during processing', async () => {
    imageProcessingRepository.markProcessed.mockResolvedValueOnce(0);

    await expect(processImage('image-1')).resolves.toMatchObject({
      status: 'skipped',
      reason: 'deleted',
    });
  });

  it('skips missing and deleted images', async () => {
    imageRepository.findById.mockResolvedValueOnce(null);
    await expect(processImage('missing')).resolves.toMatchObject({ status: 'skipped' });

    imageRepository.findById.mockResolvedValueOnce({ ...processingImage, status: 'deleted' });
    await expect(processImage('image-1')).resolves.toMatchObject({ status: 'skipped' });
  });

  it('derives variant keys from the base object key', () => {
    expect(variantKeyFor('hotel/hotel-1/image-1.jpg')).toBe('hotel/hotel-1/image-1_medium.webp');
    expect(variantKeyFor('hotel/hotel-1/image-1')).toBe('hotel/hotel-1/image-1_medium.webp');
  });
});
