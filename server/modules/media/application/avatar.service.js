const { uuidv7 } = require('uuidv7');

const ApiError = require('@utils/ApiError');
const logger = require('@config/logger.config');
const { sequelize } = require('@platform/database');

const imageRepository = require('../infrastructure/image.repository');
const imageProcessingRepository = require('../infrastructure/image-processing.repository');
const imageProcessing = require('./image-processing.service');
const mediaStorage = require('../infrastructure/media.storage');
const mediaJobs = require('../jobs');
const { requireFile, safeFilename } = require('./upload-utils');

const AVATAR_KEY_PREFIX = 'users/avatars';

class AvatarService {
  /**
   * Store a user avatar and hand AVIF conversion to the worker. The row keeps
   * the stable final key `users/avatars/<userId>.avif`; the identity module
   * waits for activation and owns the `users.profile_picture_url` update.
   */
  async uploadAvatar(userId, file) {
    requireFile(file);

    const metadata = await imageProcessing.inspect(file.buffer);
    const imageId = uuidv7();
    const extension = imageProcessing.extensionFor(metadata.format);
    const stagingKey = `${AVATAR_KEY_PREFIX}/${userId}-${imageId}.${extension}`;
    const finalKey = `${AVATAR_KEY_PREFIX}/${userId}.avif`;
    const mimeType = imageProcessing.mimeTypeFor(metadata.format);

    let upload;
    try {
      upload = await mediaStorage.putObject(stagingKey, file.buffer, mimeType);
    } catch (error) {
      throw new ApiError(500, 'UPLOAD_FAILED', 'Failed to upload image to storage', {
        originalError: error.message,
      });
    }

    try {
      await sequelize.transaction(async (transaction) => {
        await imageProcessingRepository.softDeleteAvatarsForUser(userId, { transaction });
        await imageRepository.createImage(
          {
            id: imageId,
            entityType: 'user_avatar',
            entityId: userId,
            bucketName: mediaStorage.bucketName,
            objectKey: stagingKey,
            originalFilename: safeFilename(file.originalname),
            fileSize: upload.size,
            mimeType,
            width: metadata.width,
            height: metadata.height,
            status: 'processing',
            processingProfile: 'avatar_avif',
          },
          { transaction }
        );
      });
    } catch (error) {
      await mediaStorage.removeObject(stagingKey).catch(() => {});
      throw new ApiError(500, 'METADATA_CREATE_FAILED', 'Failed to save avatar metadata', {
        originalError: error.message,
      });
    }

    try {
      await mediaJobs.enqueueAvatarProcessing(imageId);
    } catch (error) {
      await mediaStorage.removeObject(stagingKey).catch(() => {});
      await imageRepository.softDeleteImage(imageId).catch(() => {});
      throw new ApiError(503, 'UPLOAD_QUEUE_UNAVAILABLE', 'Image processing queue unavailable', {
        originalError: error.message,
      });
    }

    logger.info({ userId, imageId, stagingKey }, 'Avatar queued for AVIF processing');

    return {
      imageId,
      objectKey: finalKey,
      profilePictureUrl: await mediaStorage.publicUrl(finalKey),
      status: 'processing',
    };
  }

  /**
   * Poll a media row until the worker activates it. Used by avatar uploads so
   * the identity update happens only after the AVIF object exists.
   */
  async waitForImageActive(imageId, { timeoutMs = 60000, pollMs = 250 } = {}) {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      const image = await imageRepository.findById(imageId);
      if (!image) {
        throw new ApiError(404, 'MEDIA_ASSET_NOT_FOUND', 'Media asset not found');
      }
      if (image.status === 'active') {
        return image;
      }
      if (image.status === 'deleted') {
        throw new ApiError(409, 'MEDIA_ASSET_DELETED', 'Media asset was deleted');
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }

    throw new ApiError(503, 'MEDIA_PROCESSING_TIMEOUT', 'Image processing timed out');
  }
}

module.exports = new AvatarService();
