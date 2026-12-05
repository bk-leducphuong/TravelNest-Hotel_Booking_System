#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Re-encode legacy avatar objects that are labelled `.avif` but contain
 * JPEG/PNG bytes. Dry-run by default.
 *
 *   node scripts/media/repair-avatars.js
 *   node scripts/media/repair-avatars.js --apply
 */

require('../../register-aliases');

const sharp = require('sharp');
const { Op } = require('sequelize');

const sequelize = require('@config/database.config');
const { Users } = require('@platform/database');
const mediaStorage = require('@modules/media/infrastructure/media.storage');
const imageProcessing = require('@modules/media/application/image-processing.service');

const APPLY = process.argv.includes('--apply');
const PUBLIC_BASE = (process.env.PUBLIC_OBJECT_BASE_URL || '').replace(/\/$/, '');

function objectKeyFromUrl(url) {
  if (!url) return null;

  if (PUBLIC_BASE && url.startsWith(`${PUBLIC_BASE}/`)) {
    return decodeURIComponent(url.slice(PUBLIC_BASE.length + 1));
  }

  try {
    const pathname = new URL(url).pathname.replace(/^\//, '');
    return decodeURIComponent(pathname.replace(/^uploads\//, ''));
  } catch {
    return null;
  }
}

async function isRealAvif(buffer) {
  const metadata = await sharp(buffer).metadata();
  return metadata.format === 'heif' && metadata.compression === 'av1';
}

async function main() {
  const users = await Users.findAll({
    where: { profile_picture_url: { [Op.like]: '%.avif' } },
    attributes: ['id', 'profile_picture_url'],
  });

  let checked = 0;
  let repaired = 0;

  for (const user of users) {
    const objectKey = objectKeyFromUrl(user.profile_picture_url);
    if (!objectKey) continue;

    checked += 1;

    try {
      const buffer = await mediaStorage.getObjectBuffer(mediaStorage.bucketName, objectKey);
      if (await isRealAvif(buffer)) continue;

      console.log(`  ${user.id}  ${objectKey}  (${buffer.length} bytes, not AVIF)`);
      repaired += 1;

      if (APPLY) {
        const avif = await imageProcessing.toAvif(buffer);
        await mediaStorage.putObject(objectKey, avif, 'image/avif');
      }
    } catch (error) {
      console.warn(`  ${user.id}  ${objectKey}  skipped: ${error.message}`);
    }
  }

  console.log(`${APPLY ? 'Repaired' : 'Would repair'} ${repaired} of ${checked} avatar objects`);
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
