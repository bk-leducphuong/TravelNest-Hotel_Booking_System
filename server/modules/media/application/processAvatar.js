const logger = require('@config/logger.config');
const imageRepository = require('../infrastructure/image.repository');

const imageProcessing = require('./image-processing.service');
const imageProcessingRepository = require('../infrastructure/image-processing.repository');
const mediaStorage = require('../infrastructure/media.storage');

/**
 * Convert a staged avatar upload to AVIF in the worker.
 *
 * The final key is stable (`users/avatars/<userId>.avif`) so the identity
 * update performed by the API after this job completes does not have to change
 * when the image is re-uploaded. The worker never writes the `users` table.
 */
async function processAvatar(imageId) {
  const image = await imageRepository.findById(imageId);
  if (!image || image.status === 'deleted') {
    return { imageId, status: 'skipped', reason: 'missing' };
  }

  if (image.status === 'active' && image.mime_type === 'image/avif') {
    return { imageId, status: 'skipped', reason: 'already-active' };
  }

  const original = await mediaStorage.getObjectBuffer(image.bucket_name, image.object_key);
  await imageProcessing.inspect(original);
  const avif = await imageProcessing.toAvif(original);
  const dimensions = await imageProcessing.avifMetadata(avif);
  const objectKey = `users/avatars/${image.entity_id}.avif`;
  const upload = await mediaStorage.putObject(objectKey, avif, 'image/avif');

  const activated = await imageProcessingRepository.activateJoinPhoto(imageId, {
    objectKey,
    fileSize: upload.size,
    width: dimensions.width,
    height: dimensions.height,
    makePrimary: false,
    entityType: 'user_avatar',
    entityId: image.entity_id,
  });

  if (!activated) {
    await mediaStorage.removeObject(image.object_key).catch(() => {});
    return { imageId, status: 'skipped', reason: 'deleted' };
  }

  if (objectKey !== image.object_key) {
    await mediaStorage.removeObject(image.object_key).catch((error) => {
      logger.warn(
        { imageId, objectKey: image.object_key, error: error.message },
        'Failed to remove avatar staging object'
      );
    });
  }

  logger.info(
    { imageId, objectKey, width: dimensions.width, height: dimensions.height },
    'Avatar AVIF stored and activated'
  );

  return {
    imageId,
    status: 'active',
    objectKey,
    width: dimensions.width,
    height: dimensions.height,
  };
}

module.exports = { processAvatar };
