#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Re-encode legacy room photos labelled `image/avif` but stored as JPEG/PNG.
 * Dry-run by default.
 *
 *   node scripts/media/repair-room-photos.js
 *   node scripts/media/repair-room-photos.js --apply
 */

require('../../register-aliases');

const sharp = require('sharp');

const sequelize = require('@config/database.config');
const { images } = require('@platform/database');
const mediaStorage = require('@modules/media/infrastructure/media.storage');
const imageProcessing = require('@modules/media/application/image-processing.service');

const APPLY = process.argv.includes('--apply');

async function isRealAvif(buffer) {
  const metadata = await sharp(buffer).metadata();
  return metadata.format === 'heif' && metadata.compression === 'av1';
}

async function main() {
  const rows = await images.findAll({
    where: {
      entity_type: 'room',
      mime_type: 'image/avif',
      status: 'active',
    },
    attributes: ['id', 'bucket_name', 'object_key', 'file_size', 'width', 'height'],
    order: [['uploaded_at', 'ASC']],
  });

  let repaired = 0;

  for (const image of rows) {
    try {
      const buffer = await mediaStorage.getObjectBuffer(image.bucket_name, image.object_key);
      if (await isRealAvif(buffer)) continue;

      console.log(`  ${image.id}  ${image.object_key}  (${buffer.length} bytes, not AVIF)`);
      repaired += 1;

      if (APPLY) {
        const avif = await imageProcessing.toAvif(buffer);
        const dimensions = await imageProcessing.avifMetadata(avif);
        await mediaStorage.putObject(image.object_key, avif, 'image/avif');
        await image.update({
          file_size: avif.length,
          width: dimensions.width || image.width,
          height: dimensions.height || image.height,
        });
      }
    } catch (error) {
      console.warn(`  ${image.id}  ${image.object_key}  skipped: ${error.message}`);
    }
  }

  console.log(`${APPLY ? 'Repaired' : 'Would repair'} ${repaired} of ${rows.length} room photos`);
}

(async () => {
  try {
    await main();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
})();
