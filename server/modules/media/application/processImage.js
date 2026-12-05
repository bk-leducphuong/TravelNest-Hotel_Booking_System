const { uuidv7 } = require('uuidv7');

const logger = require('@config/logger.config');
const imageRepository = require('../infrastructure/image.repository');
const imageProcessingRepository = require('../infrastructure/image-processing.repository');

const mediaStorage = require('../infrastructure/media.storage');
const imageProcessing = require('./image-processing.service');

const VARIANT_TYPE = 'medium_webp';

function variantKeyFor(objectKey) {
  return `${objectKey.replace(/\.[^./]+$/, '')}_medium.webp`;
}

/**
 * Generate the `medium_webp` variant for one image and activate it.
 *
 * Idempotent: the variant upload overwrites the same key and the row insert is
 * `WHERE NOT EXISTS`, so a retried job cannot duplicate rows. Missing/deleted
 * images are skipped; MySQL remains the source of truth for status.
 */
async function processImage(imageId, { force = false } = {}) {
  const image = await imageRepository.findById(imageId);
  if (!image || image.status === 'deleted') {
    return { imageId, status: 'skipped', reason: 'missing' };
  }

  const existingVariant = await imageProcessingRepository.findVariantByType(imageId, VARIANT_TYPE);
  if (!force && image.status === 'active' && existingVariant) {
    return { imageId, status: 'skipped', reason: 'already-active' };
  }

  const original = await mediaStorage.getObjectBuffer(image.bucket_name, image.object_key);
  const variant = await imageProcessing.mediumWebp(original);
  const objectKey = variantKeyFor(image.object_key);

  const upload = await mediaStorage.putObject(objectKey, variant.buffer, variant.mimeType);
  const variantData = {
    imageId,
    variantType: VARIANT_TYPE,
    bucketName: image.bucket_name,
    objectKey,
    fileSize: upload.size,
    width: variant.width,
    height: variant.height,
  };

  if (existingVariant) {
    // Backfill/reprocess: keep the row, refresh bytes metadata.
    await imageProcessingRepository.updateVariant(variantData);
  } else {
    await imageProcessingRepository.createVariantIfMissing({
      ...variantData,
      id: uuidv7(),
    });
  }

  let { width, height } = image;
  if (!width || !height) {
    const originalMetadata = await imageProcessing.inspect(original);
    width = width || originalMetadata.width;
    height = height || originalMetadata.height;
  }

  const activated = await imageProcessingRepository.markProcessed(imageId, {
    width,
    height,
    makePrimary: Boolean(image.is_primary),
    entityType: image.entity_type,
    entityId: image.entity_id,
  });
  if (!activated) {
    return { imageId, status: 'skipped', reason: 'deleted' };
  }

  logger.info({ imageId, objectKey, width, height }, 'Image processed and activated');

  return { imageId, status: 'active', objectKey, width, height };
}

module.exports = { processImage, variantKeyFor, VARIANT_TYPE };
