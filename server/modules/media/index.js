const imageService = require('./application/image.service');
const avatarService = require('./application/avatar.service');
const attachmentService = require('./application/conversation-attachment.service');
const imageRepository = require('./infrastructure/image.repository');
const mediaStorage = require('./infrastructure/media.storage');
const imageRoutes = require('./api/image.routes');
const jobs = require('./jobs');

/**
 * Media module - public interface.
 *
 * Owns all image upload/read/delete paths: entity images, avatars, join photos
 * and chat attachments. Everything is stored via media.storage with an
 * `images` row and a BullMQ processing profile. Originals and variants live in
 * MinIO/S3; rows live in `images` / `image_variants`.
 */
module.exports = {
  // HTTP edge (mounted by routes/v1/index.js).
  imageRoutes,

  // Image use-cases (image.service.js).
  image: imageService,
  uploadAvatar: (userId, file) => avatarService.uploadAvatar(userId, file),
  uploadJoinPhotos: (args) => imageService.uploadJoinPhotos(args),
  waitForImageActive: (imageId, options) => avatarService.waitForImageActive(imageId, options),
  uploadConversationAttachment: (args) => attachmentService.uploadConversationAttachment(args),
  MAX_JOIN_PHOTOS: imageService.MAX_JOIN_PHOTOS,
  MAX_JOIN_UPLOAD_BYTES: imageService.MAX_JOIN_UPLOAD_BYTES,

  // Storage primitives shared by non-image modules (messaging).
  removeObject: (objectKey) => mediaStorage.removeObject(objectKey),
  statObject: (objectKey) => mediaStorage.statObject(objectKey),
  presignedUrl: (objectKey, ttlSeconds) => mediaStorage.presignedUrl(objectKey, ttlSeconds),

  // Catalog destination cards read city imagery through this seam.
  getCityImagesByCityIds: (cityIds, options) =>
    imageRepository.getCityImagesByCityIds(cityIds, options),

  // Worker queues.
  jobs,
};
