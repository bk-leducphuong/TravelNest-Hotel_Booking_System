const { uuidv7 } = require('uuidv7');

const ApiError = require('@utils/ApiError');
const logger = require('@config/logger.config');
const { sequelize } = require('@platform/database');
const imageRepository = require('../infrastructure/image.repository');
const imageProcessingRepository = require('../infrastructure/image-processing.repository');

const imageProcessing = require('./image-processing.service');
const { mapLimit, requireFile, safeFilename } = require('./upload-utils');
const mediaStorage = require('../infrastructure/media.storage');
const mediaJobs = require('../jobs');

const VALID_ENTITY_TYPES = ['hotel', 'room', 'review', 'user_avatar', 'city', 'country'];
// Join photos are converted to AVIF in the worker; keep the API-bound buffer
// bounded so a single request cannot exhaust the API heap.
const MAX_JOIN_PHOTOS = 10;
const MAX_JOIN_UPLOAD_BYTES = 120 * 1024 * 1024;
const JOIN_UPLOAD_CONCURRENCY = 4;

function validateEntityType(entityType) {
  if (!VALID_ENTITY_TYPES.includes(entityType)) {
    throw new ApiError(
      400,
      'INVALID_ENTITY_TYPE',
      `Invalid entity type: ${entityType}. Valid types are: ${VALID_ENTITY_TYPES.join(', ')}`,
      { entityType, validEntityTypes: VALID_ENTITY_TYPES }
    );
  }
}

function toNumberOrNull(value) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
}

function toImageResponse(image) {
  const variants = {};

  for (const variant of image.image_variants || []) {
    variants[variant.variant_type] = {
      url: variant.object_key,
      width: toNumberOrNull(variant.width),
      height: toNumberOrNull(variant.height),
      fileSize: toNumberOrNull(variant.file_size) || 0,
    };
  }

  return {
    id: image.id,
    originalFilename: image.original_filename,
    fileSize: toNumberOrNull(image.file_size) || 0,
    mimeType: image.mime_type,
    width: toNumberOrNull(image.width),
    height: toNumberOrNull(image.height),
    isPrimary: Boolean(image.is_primary),
    displayOrder: toNumberOrNull(image.display_order) || 0,
    status: image.status,
    uploadedAt: image.uploaded_at,
    url: image.object_key,
    variants,
  };
}

/**
 * Image use-cases.
 *
 * The API writes the original and the row, then hands processing to BullMQ;
 * the worker builds the `medium_webp` variant with sharp. Responses keep the
 * Go media service's shapes and error codes.
 */
class ImageService {
  async uploadImage(entityType, entityId, file, isPrimary = false) {
    requireFile(file);
    validateEntityType(entityType);

    const metadata = await imageProcessing.inspect(file.buffer);
    const imageId = uuidv7();
    const extension = imageProcessing.extensionFor(metadata.format);
    const mimeType = imageProcessing.mimeTypeFor(metadata.format);
    const objectKey = `${entityType}/${entityId}/${imageId}.${extension}`;

    let upload;
    try {
      upload = await mediaStorage.putObject(objectKey, file.buffer, mimeType);
    } catch (error) {
      throw new ApiError(500, 'UPLOAD_FAILED', 'Failed to upload image', {
        originalError: error.message,
      });
    }

    try {
      await sequelize.transaction(async (transaction) => {
        if (isPrimary) {
          await imageProcessingRepository.clearProcessingPrimaries(entityType, entityId, {
            transaction,
          });
        }

        await imageRepository.createImage(
          {
            id: imageId,
            entityType,
            entityId,
            bucketName: mediaStorage.bucketName,
            objectKey,
            originalFilename: safeFilename(file.originalname),
            fileSize: upload.size,
            mimeType,
            width: metadata.width,
            height: metadata.height,
            isPrimary,
            status: 'processing',
            processingProfile: 'entity',
          },
          { transaction }
        );
      });
    } catch (error) {
      await mediaStorage.removeObject(objectKey).catch(() => {});
      throw new ApiError(500, 'METADATA_CREATE_FAILED', 'Failed to save image metadata', {
        originalError: error.message,
      });
    }

    try {
      await mediaJobs.enqueueImageProcessing(imageId);
    } catch (error) {
      // The reconcile sweep picks up rows that stay `processing`.
      logger.warn({ imageId, error: error.message }, 'Failed to enqueue image processing');
    }

    logger.info({ imageId, entityType, entityId, isPrimary }, 'Image uploaded');

    return {
      id: imageId,
      entityType,
      entityId,
      originalFilename: safeFilename(file.originalname),
      fileSize: upload.size,
      mimeType,
      isPrimary: Boolean(isPrimary),
      status: 'processing',
      message: 'Image uploaded and queued for processing',
    };
  }

  async getImages(entityType, entityId) {
    validateEntityType(entityType);

    try {
      const rows = await imageProcessingRepository.findByEntityWithVariants(
        entityType,
        entityId,
        'active'
      );
      return rows.map(toImageResponse);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(500, 'GET_IMAGES_FAILED', 'Failed to get images', {
        originalError: error.message,
      });
    }
  }

  async deleteImage(imageId) {
    const image = await imageRepository.findById(imageId);
    if (!image) {
      throw new ApiError(404, 'IMAGE_NOT_FOUND', 'Image not found');
    }

    if (image.status === 'deleted') {
      throw new ApiError(400, 'IMAGE_ALREADY_DELETED', 'Image already deleted');
    }

    await imageRepository.softDeleteImage(imageId);
    logger.info({ imageId }, 'Image soft deleted');

    return { id: imageId, message: 'Image deleted successfully' };
  }

  async hardDeleteImage(imageId) {
    throw new ApiError(
      501,
      'HARD_DELETE_NOT_IMPLEMENTED',
      'Hard delete is not exposed in media v1',
      {
        imageId,
      }
    );
  }

  async setPrimaryImage(entityType, entityId, imageId) {
    const image = await imageRepository.findById(imageId);
    if (!image) {
      throw new ApiError(404, 'IMAGE_NOT_FOUND', 'Image not found');
    }

    if (image.entity_type !== entityType || image.entity_id !== entityId) {
      throw new ApiError(
        403,
        'IMAGE_NOT_BELONGS_TO_ENTITY',
        'Image does not belong to this entity'
      );
    }

    if (image.status !== 'active') {
      throw new ApiError(400, 'INVALID_IMAGE_STATUS', 'Cannot set non-active image as primary');
    }

    await imageRepository.setPrimaryImage(entityType, entityId, imageId);
    logger.info({ imageId, entityType, entityId }, 'Primary image set');

    return { id: imageId, message: 'Primary image set successfully' };
  }

  /**
   * Accept join/onboarding room photos and hand AVIF conversion to the worker.
   *
   * The API only buffers and stores the originals; each row starts as
   * `processing` and the worker converts it to a real AVIF object before
   * activating it. `imageUrls` are the intended final AVIF URLs. The upload is
   * capped by count and total request size so the API heap stays bounded.
   */
  async uploadJoinPhotos({ hotelId, roomId, files }) {
    if (!Array.isArray(files) || files.length === 0) {
      throw new ApiError(400, 'NO_FILES_UPLOADED', 'No files uploaded');
    }

    if (files.length > MAX_JOIN_PHOTOS) {
      throw new ApiError(400, 'TOO_MANY_FILES', `Too many files uploaded (max ${MAX_JOIN_PHOTOS})`);
    }

    const uploadedKeys = [];

    try {
      const prepared = await mapLimit(files, JOIN_UPLOAD_CONCURRENCY, async (file, index) => {
        requireFile(file, 'INVALID_FILE');
        const metadata = await imageProcessing.inspect(file.buffer);
        const imageId = uuidv7();
        const extension = imageProcessing.extensionFor(metadata.format);
        const objectKey = `hotels/${hotelId}/rooms/${roomId}/${imageId}.${extension}`;
        const upload = await mediaStorage.putObject(
          objectKey,
          file.buffer,
          imageProcessing.mimeTypeFor(metadata.format)
        );

        uploadedKeys.push(objectKey);

        return {
          imageId,
          objectKey,
          fileSize: upload.size,
          width: metadata.width,
          height: metadata.height,
          mimeType: imageProcessing.mimeTypeFor(metadata.format),
          originalFilename: safeFilename(file.originalname),
          displayOrder: index,
        };
      });

      await sequelize.transaction(async (transaction) => {
        await imageProcessingRepository.clearProcessingPrimaries('room', roomId, {
          transaction,
        });

        for (const photo of prepared) {
          await imageRepository.createImage(
            {
              id: photo.imageId,
              entityType: 'room',
              entityId: roomId,
              bucketName: mediaStorage.bucketName,
              objectKey: photo.objectKey,
              originalFilename: photo.originalFilename,
              fileSize: photo.fileSize,
              mimeType: photo.mimeType,
              width: photo.width,
              height: photo.height,
              displayOrder: photo.displayOrder,
              isPrimary: photo.displayOrder === 0,
              status: 'processing',
              processingProfile: 'join_avif',
            },
            { transaction }
          );
        }
      });

      for (const photo of prepared) {
        try {
          await mediaJobs.enqueueJoinPhotoProcessing(photo.imageId);
        } catch (error) {
          // The reconcile sweep picks up rows that stay `processing`.
          logger.warn(
            { imageId: photo.imageId, error: error.message },
            'Failed to enqueue join photo processing'
          );
        }
      }

      const imageUrls = await Promise.all(
        prepared.map((photo) =>
          mediaStorage.publicUrl(`hotels/${hotelId}/rooms/${roomId}/${photo.imageId}.avif`)
        )
      );

      logger.info(
        { hotelId, roomId, count: prepared.length },
        'Join photos queued for AVIF processing'
      );

      return {
        imageUrls,
        imageIds: prepared.map((photo) => photo.imageId),
        count: prepared.length,
        status: 'processing',
      };
    } catch (error) {
      await Promise.allSettled(uploadedKeys.map((key) => mediaStorage.removeObject(key)));

      if (error instanceof ApiError) throw error;
      throw new ApiError(500, 'IMAGE_PROCESSING_FAILED', 'Failed to process images', {
        originalError: error.message,
      });
    }
  }
}

module.exports = new ImageService();
module.exports.ImageService = ImageService;
module.exports.VALID_ENTITY_TYPES = VALID_ENTITY_TYPES;
module.exports.MAX_JOIN_PHOTOS = MAX_JOIN_PHOTOS;
module.exports.MAX_JOIN_UPLOAD_BYTES = MAX_JOIN_UPLOAD_BYTES;
