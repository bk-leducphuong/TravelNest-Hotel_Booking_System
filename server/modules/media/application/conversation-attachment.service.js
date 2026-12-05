const { uuidv7 } = require('uuidv7');

const ApiError = require('@utils/ApiError');
const logger = require('@config/logger.config');

const imageRepository = require('../infrastructure/image.repository');
const imageProcessing = require('./image-processing.service');
const mediaStorage = require('../infrastructure/media.storage');
const mediaJobs = require('../jobs');
const { requireFile, safeFilename } = require('./upload-utils');

class ConversationAttachmentService {
  /**
   * Store a chat attachment through the shared media pipeline. The original is
   * available immediately for the message; the worker adds the medium_webp
   * variant asynchronously.
   */
  async uploadConversationAttachment({
    conversationId,
    senderUserId,
    file,
    allowedFormats = null,
  }) {
    requireFile(file, 'ATTACHMENT_INVALID');

    const metadata = await imageProcessing.inspect(file.buffer);
    if (allowedFormats && !allowedFormats.has(metadata.format)) {
      throw new ApiError(
        400,
        'UNSUPPORTED_IMAGE_FORMAT',
        'Only JPEG, PNG, WebP and GIF images are supported.'
      );
    }
    const imageId = uuidv7();
    const extension = imageProcessing.extensionFor(metadata.format);
    const mimeType = imageProcessing.mimeTypeFor(metadata.format);
    const objectKey = `messaging/${conversationId}/${senderUserId}/${imageId}.${extension}`;

    let upload;
    try {
      upload = await mediaStorage.putObject(objectKey, file.buffer, mimeType);
    } catch (error) {
      throw new ApiError(500, 'ATTACHMENT_STORAGE_FAILED', 'Failed to store attachment', {
        originalError: error.message,
      });
    }

    try {
      await imageRepository.createImage({
        id: imageId,
        entityType: 'conversation',
        entityId: conversationId,
        bucketName: mediaStorage.bucketName,
        objectKey,
        originalFilename: safeFilename(file.originalname),
        fileSize: upload.size,
        mimeType,
        width: metadata.width,
        height: metadata.height,
        status: 'processing',
        processingProfile: 'attachment',
      });
    } catch (error) {
      await mediaStorage.removeObject(objectKey).catch(() => {});
      throw new ApiError(500, 'ATTACHMENT_METADATA_FAILED', 'Failed to save attachment metadata', {
        originalError: error.message,
      });
    }

    try {
      await mediaJobs.enqueueImageProcessing(imageId);
    } catch (error) {
      // The original is already usable; reconcile will add the variant later.
      logger.warn({ imageId, error: error.message }, 'Failed to enqueue attachment processing');
    }

    return { objectKey, mimeType, sizeBytes: upload.size };
  }
}

module.exports = new ConversationAttachmentService();
