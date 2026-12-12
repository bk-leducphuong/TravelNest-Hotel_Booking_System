const { Op, QueryTypes } = require('sequelize');

const sequelize = require('@platform/database/connection');
const { Images, ImageVariants } = require('@platform/database');

/**
 * Image read/write helpers used by the media module.
 *
 * Media owns the `images` and `image_variants` tables. Kept separate from
 * `image.repository.js` so neither file grows into a god object.
 */
class ImageProcessingRepository {
  /**
   * Find active images for an entity including their variants in one query.
   */
  async findByEntityWithVariants(entityType, entityId, status = 'active') {
    return await Images.findAll({
      where: {
        entity_type: entityType,
        entity_id: entityId,
        status,
      },
      include: [
        {
          model: ImageVariants,
          as: 'image_variants',
          attributes: [
            'id',
            'variant_type',
            'bucket_name',
            'object_key',
            'file_size',
            'width',
            'height',
            'created_at',
          ],
        },
      ],
      order: [
        ['is_primary', 'DESC'],
        ['display_order', 'ASC'],
        ['uploaded_at', 'DESC'],
      ],
    });
  }

  /**
   * Find one variant row for an image.
   */
  async findVariantByType(imageId, variantType) {
    return await ImageVariants.findOne({
      where: { image_id: imageId, variant_type: variantType },
      attributes: ['id', 'variant_type', 'object_key', 'file_size', 'width', 'height'],
    });
  }

  /**
   * Insert a variant row unless one already exists for the image/type.
   * `INSERT ... SELECT ... WHERE NOT EXISTS` keeps concurrent workers safe.
   */
  async createVariantIfMissing(variantData) {
    const { id, imageId, variantType, bucketName, objectKey, fileSize, width, height } =
      variantData;

    const [, affectedRows] = await sequelize.query(
      `INSERT INTO image_variants
         (id, image_id, variant_type, bucket_name, object_key, file_size, width, height, created_at)
       SELECT :id, :imageId, :variantType, :bucketName, :objectKey, :fileSize, :width, :height,
              CURRENT_TIMESTAMP
        WHERE NOT EXISTS (
          SELECT 1 FROM image_variants WHERE image_id = :imageId AND variant_type = :variantType
        )`,
      {
        replacements: {
          id,
          imageId,
          variantType,
          bucketName,
          objectKey,
          fileSize,
          width: width ?? null,
          height: height ?? null,
        },
        type: QueryTypes.INSERT,
      }
    );

    return Number(affectedRows) || 0;
  }

  /**
   * Images stuck in `processing` since before the cutoff. The reconcile sweep
   * re-enqueues them; MySQL stays the source of truth.
   */
  async findProcessingOlderThan(cutoff, limit = 100) {
    return await Images.findAll({
      where: {
        status: 'processing',
        processing_profile: { [Op.in]: ['entity', 'attachment'] },
        uploaded_at: { [Op.lte]: cutoff },
      },
      attributes: ['id'],
      order: [['uploaded_at', 'ASC']],
      limit,
    });
  }

  /**
   * Clear `is_primary` on other rows still processing for the entity so a new
   * primary upload cannot collide with a stuck processing primary. Active
   * primaries are intentionally left alone until the new image activates.
   */
  async clearProcessingPrimaries(entityType, entityId, options = {}) {
    await Images.update(
      { is_primary: null },
      {
        where: {
          entity_type: entityType,
          entity_id: entityId,
          status: 'processing',
          is_primary: true,
        },
        transaction: options.transaction,
      }
    );
  }

  /** Join photos stuck in processing since before the cutoff. */
  async findProcessingJoinPhotosOlderThan(cutoff, limit = 100) {
    return await Images.findAll({
      where: {
        status: 'processing',
        processing_profile: 'join_avif',
        entity_type: 'room',
        uploaded_at: { [Op.lte]: cutoff },
      },
      attributes: ['id'],
      order: [['uploaded_at', 'ASC']],
      limit,
    });
  }

  /** Avatars stuck in processing since before the cutoff. */
  async findProcessingAvatarsOlderThan(cutoff, limit = 100) {
    return await Images.findAll({
      where: {
        status: 'processing',
        processing_profile: 'avatar_avif',
        entity_type: 'user_avatar',
        uploaded_at: { [Op.lte]: cutoff },
      },
      attributes: ['id'],
      order: [['uploaded_at', 'ASC']],
      limit,
    });
  }

  /** Mark all previous avatar rows for a user deleted (stable key is reused). */
  async softDeleteAvatarsForUser(userId, options = {}) {
    await Images.update(
      {
        status: 'deleted',
        is_primary: null,
        deleted_at: new Date(),
      },
      {
        where: {
          entity_type: 'user_avatar',
          entity_id: userId,
          status: { [Op.ne]: 'deleted' },
        },
        transaction: options.transaction,
      }
    );
  }

  /**
   * Clear the primary flag on every other row for an entity (including rows
   * still processing) so a requested primary can be promoted without tripping
   * the unique_primary index.
   */
  async clearOtherPrimaries(entityType, entityId, imageId, options = {}) {
    await Images.update(
      { is_primary: null },
      {
        where: {
          entity_type: entityType,
          entity_id: entityId,
          id: { [Op.ne]: imageId },
          status: { [Op.ne]: 'deleted' },
        },
        transaction: options.transaction,
      }
    );
  }

  /**
   * Update an existing variant row in place (used when reprocessing a legacy
   * placeholder variant).
   */
  async updateVariant(variantData) {
    const { imageId, variantType, bucketName, objectKey, fileSize, width, height } = variantData;

    const [affectedRows] = await ImageVariants.update(
      {
        bucket_name: bucketName,
        object_key: objectKey,
        file_size: fileSize,
        width,
        height,
      },
      { where: { image_id: imageId, variant_type: variantType } }
    );

    return Number(affectedRows) || 0;
  }

  /**
   * Mark an image processed after its variants are stored. A soft-deleted
   * image is never resurrected by a worker that started before the delete.
   * If this image was requested as primary, clear the previous active primary
   * in the same transaction and promote it only after processing succeeds.
   */
  async markProcessed(
    imageId,
    { width = null, height = null, makePrimary = false, entityType = null, entityId = null } = {}
  ) {
    return sequelize.transaction(async (transaction) => {
      if (makePrimary && entityType && entityId) {
        await Images.update(
          { is_primary: null },
          {
            where: {
              entity_type: entityType,
              entity_id: entityId,
              status: 'active',
              id: { [Op.ne]: imageId },
              is_primary: true,
            },
            transaction,
          }
        );
      }

      const [affectedRows] = await Images.update(
        {
          width,
          height,
          status: 'active',
          has_thumbnail: true,
          has_compressed: true,
          updated_at: new Date(),
          ...(makePrimary ? { is_primary: true } : {}),
        },
        {
          where: { id: imageId, status: { [Op.ne]: 'deleted' } },
          transaction,
        }
      );

      return Number(affectedRows) || 0;
    });
  }

  /**
   * Activate a join photo after the worker has written its AVIF object.
   * The original staging object key is replaced with the final `.avif` key.
   */
  async activateJoinPhoto(
    imageId,
    {
      objectKey,
      fileSize,
      width = null,
      height = null,
      makePrimary = false,
      entityType = 'room',
      entityId = null,
    } = {}
  ) {
    return sequelize.transaction(async (transaction) => {
      if (makePrimary && entityType && entityId) {
        await Images.update(
          { is_primary: null },
          {
            where: {
              entity_type: entityType,
              entity_id: entityId,
              status: 'active',
              id: { [Op.ne]: imageId },
              is_primary: true,
            },
            transaction,
          }
        );
      }

      const [affectedRows] = await Images.update(
        {
          object_key: objectKey,
          mime_type: 'image/avif',
          file_size: fileSize,
          width,
          height,
          status: 'active',
          updated_at: new Date(),
          is_primary: makePrimary ? true : null,
        },
        {
          where: { id: imageId, status: { [Op.ne]: 'deleted' } },
          transaction,
        }
      );

      return Number(affectedRows) || 0;
    });
  }
}

module.exports = new ImageProcessingRepository();
