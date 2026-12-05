const logger = require('@config/logger.config');
const imageRepository = require('../infrastructure/image.repository');

const imageProcessing = require('./image-processing.service');
const imageProcessingRepository = require('../infrastructure/image-processing.repository');
const mediaStorage = require('../infrastructure/media.storage');

function finalAvifKey(objectKey) {
  if (objectKey.endsWith('.avif')) return objectKey;
  return `${objectKey.replace(/\.[^./]+$/, '')}.avif`;
}

/**
 * Convert a join/onboarding room photo to AVIF in the worker and activate it.
 *
 * The API stores the original at a staging key and creates the row as
 * `processing`; this job writes the final `.avif` object and replaces the row's
 * object key/mime/size. Idempotent: a retry overwrites the same final key.
 */
async function processJoinPhoto(imageId) {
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
  const objectKey = finalAvifKey(image.object_key);
  const upload = await mediaStorage.putObject(objectKey, avif, 'image/avif');

  const activated = await imageProcessingRepository.activateJoinPhoto(imageId, {
    objectKey,
    fileSize: upload.size,
    width: dimensions.width,
    height: dimensions.height,
    makePrimary: Boolean(image.is_primary),
    entityType: image.entity_type,
    entityId: image.entity_id,
  });

  if (!activated) {
    if (objectKey !== image.object_key) {
      await mediaStorage.removeObject(objectKey).catch(() => {});
    }
    return { imageId, status: 'skipped', reason: 'deleted' };
  }

  if (objectKey !== image.object_key) {
    await mediaStorage.removeObject(image.object_key).catch((error) => {
      logger.warn(
        { imageId, objectKey: image.object_key, error: error.message },
        'Failed to remove join photo staging object'
      );
    });
  }

  logger.info(
    { imageId, objectKey, width: dimensions.width, height: dimensions.height },
    'Join photo AVIF stored and activated'
  );

  return {
    imageId,
    status: 'active',
    objectKey,
    width: dimensions.width,
    height: dimensions.height,
  };
}

module.exports = { processJoinPhoto, finalAvifKey };
