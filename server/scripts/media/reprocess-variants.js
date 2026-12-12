#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Re-enqueue images whose `medium_webp` variant is a placeholder.
 *
 * The retired Go media service wrote original JPEG/PNG bytes into the
 * `medium_webp` object key; those rows usually have
 * `image_variants.file_size == images.file_size`. Dry-run by default.
 *
 *   node scripts/media/reprocess-variants.js
 *   node scripts/media/reprocess-variants.js --apply
 *   node scripts/media/reprocess-variants.js --all --apply
 */

require('../../register-aliases');

const sequelize = require('@platform/database/connection');
const { images } = require('@platform/database');
const mediaJobs = require('@modules/media/jobs');

const APPLY = process.argv.includes('--apply');
const ALL = process.argv.includes('--all');

async function main() {
  const rows = await images.findAll({
    where: { status: 'active' },
    include: [
      {
        association: 'image_variants',
        required: false,
      },
    ],
    order: [['uploaded_at', 'ASC']],
  });

  const candidates = rows.filter((image) => {
    const medium = (image.image_variants || []).find(
      (variant) => variant.variant_type === 'medium_webp'
    );

    if (ALL) return true;
    return !medium || Number(medium.file_size) === Number(image.file_size);
  });

  console.log(
    `${APPLY ? 'Reprocessing' : 'Would reprocess'} ${candidates.length} of ${rows.length} active images`
  );

  for (const image of candidates) {
    console.log(`  ${image.id}  ${image.object_key}  (${image.file_size} bytes)`);
    if (APPLY) {
      await mediaJobs.enqueueImageProcessing(image.id, { force: true });
    }
  }

  if (APPLY && candidates.length > 0) {
    console.log('Jobs enqueued; run the worker to regenerate variants.');
  }
}

(async () => {
  try {
    await main();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await mediaJobs.closeQueues();
    await sequelize.close();
  }
})();
