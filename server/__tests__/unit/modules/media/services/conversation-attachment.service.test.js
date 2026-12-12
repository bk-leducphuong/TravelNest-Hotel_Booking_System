jest.mock('@platform/logging', () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn() }));
jest.mock('@modules/media/repositories/image.repository', () => ({
  createImage: jest.fn(),
}));
jest.mock('@modules/media/services/image-processing.service', () => ({
  inspect: jest.fn(),
  extensionFor: jest.fn((format) => (format === 'jpeg' ? 'jpg' : format)),
  mimeTypeFor: jest.fn((format) => `image/${format}`),
}));
jest.mock('@modules/media/adapters/media.storage', () => ({
  bucketName: 'uploads',
  putObject: jest.fn(),
  removeObject: jest.fn(),
}));
jest.mock('@modules/media/jobs', () => ({
  enqueueImageProcessing: jest.fn(),
}));

const imageRepository = require('@modules/media/repositories/image.repository');
const imageProcessing = require('@modules/media/services/image-processing.service');
const mediaStorage = require('@modules/media/adapters/media.storage');
const mediaJobs = require('@modules/media/jobs');
const attachmentService = require('@modules/media/services/conversation-attachment.service');

function file(overrides = {}) {
  return {
    buffer: Buffer.from('image-bytes'),
    originalname: 'chat.jpeg',
    mimetype: 'image/jpeg',
    ...overrides,
  };
}

describe('conversation attachment service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    imageProcessing.inspect.mockResolvedValue({ format: 'jpeg', width: 800, height: 600 });
    imageProcessing.extensionFor.mockImplementation((format) =>
      format === 'jpeg' ? 'jpg' : format
    );
    imageProcessing.mimeTypeFor.mockImplementation((format) => `image/${format}`);
    mediaStorage.putObject.mockResolvedValue({ size: 321 });
    mediaJobs.enqueueImageProcessing.mockResolvedValue({ id: 'job' });
    imageRepository.createImage.mockResolvedValue({});
  });

  it('stores the original, creates an attachment profile row and enqueues the variant', async () => {
    const result = await attachmentService.uploadConversationAttachment({
      conversationId: 'conversation-1',
      senderUserId: 'user-1',
      file: file(),
    });

    expect(mediaStorage.putObject).toHaveBeenCalledWith(
      expect.stringMatching(/^messaging\/conversation-1\/user-1\/[0-9a-f-]+\.jpg$/),
      expect.any(Buffer),
      'image/jpeg'
    );
    expect(imageRepository.createImage).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'conversation',
        entityId: 'conversation-1',
        status: 'processing',
        processingProfile: 'attachment',
        mimeType: 'image/jpeg',
      })
    );
    expect(mediaJobs.enqueueImageProcessing).toHaveBeenCalledWith(expect.any(String));
    expect(result).toMatchObject({ mimeType: 'image/jpeg', sizeBytes: 321 });
  });

  it('rejects formats outside the caller allowlist', async () => {
    imageProcessing.inspect.mockResolvedValueOnce({ format: 'avif', width: 1, height: 1 });

    await expect(
      attachmentService.uploadConversationAttachment({
        conversationId: 'conversation-1',
        senderUserId: 'user-1',
        file: file(),
        allowedFormats: new Set(['jpeg', 'png']),
      })
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_IMAGE_FORMAT' });
    expect(mediaStorage.putObject).not.toHaveBeenCalled();
  });
});
