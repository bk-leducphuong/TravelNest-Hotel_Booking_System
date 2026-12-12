const { Op } = require('sequelize');
const { images, image_variants } = require('@platform/database');
const { Images, ImageVariants } = require('@platform/database');
const sequelize = require('@platform/database/connection');

/**
 * Image Repository - Contains all database operations for images
 * Only repositories may import Sequelize models
 */
class ImageRepository {
  /**
   * Create a new image record
   * @param {object} imageData - Image data to insert
   * @returns {Promise<object>} - Created image record
   */
  async createImage(imageData, options = {}) {
    const {
      id,
      entityType,
      entityId,
      bucketName,
      objectKey,
      originalFilename,
      fileSize,
      mimeType,
      width = null,
      height = null,
      displayOrder = 0,
      isPrimary,
      status,
      processingProfile = 'entity',
    } = imageData;

    return await Images.create(
      {
        id,
        entity_type: entityType,
        entity_id: entityId,
        bucket_name: bucketName,
        object_key: objectKey,
        original_filename: originalFilename,
        file_size: fileSize,
        mime_type: mimeType,
        width,
        height,
        display_order: displayOrder,
        is_primary: isPrimary ? true : null,
        status: status || 'processing',
        processing_profile: processingProfile,
      },
      { transaction: options.transaction }
    );
  }

  /**
   * Find images by entity type and entity ID
   * @param {string} entityType - Entity type (hotel, room, review, user_avatar)
   * @param {string} entityId - Entity ID
   * @param {string} status - Image status filter (default: 'active')
   * @returns {Promise<Array>} - Array of image records
   */
  async findByEntity(entityType, entityId, status = 'active') {
    return await Images.findAll({
      where: {
        entity_type: entityType,
        entity_id: entityId,
        status: status,
      },
      attributes: [
        'id',
        'original_filename',
        'file_size',
        'mime_type',
        'width',
        'height',
        'is_primary',
        'display_order',
        'status',
        'bucket_name',
        'object_key',
        'uploaded_at',
      ],
      order: [
        ['is_primary', 'DESC'],
        ['display_order', 'ASC'],
        ['uploaded_at', 'DESC'],
      ],
    });
  }

  /**
   * Find image by ID
   * @param {string} imageId - Image ID
   * @returns {Promise<object|null>} - Image record or null
   */
  async findById(imageId) {
    return await Images.findOne({
      where: { id: imageId },
      attributes: [
        'id',
        'entity_type',
        'entity_id',
        'bucket_name',
        'object_key',
        'original_filename',
        'file_size',
        'mime_type',
        'width',
        'height',
        'is_primary',
        'display_order',
        'status',
        'uploaded_at',
      ],
    });
  }

  /**
   * Update image record
   * @param {string} imageId - Image ID
   * @param {object} updateData - Data to update
   * @returns {Promise<number>} - Number of affected rows
   */
  async updateImage(imageId, updateData) {
    const [affectedRows] = await Images.update(updateData, {
      where: { id: imageId },
    });
    return affectedRows;
  }

  /**
   * Soft delete image (set status to 'deleted')
   * @param {string} imageId - Image ID
   * @returns {Promise<number>} - Number of affected rows
   */
  async softDeleteImage(imageId) {
    const [affectedRows] = await Images.update(
      {
        status: 'deleted',
        // A deleted row must not keep the primary slot occupied: the unique
        // index is (entity_type, entity_id, is_primary, status), so deleting a
        // primary image twice over time would otherwise conflict.
        is_primary: null,
        deleted_at: new Date(),
      },
      {
        where: { id: imageId },
      }
    );
    return affectedRows;
  }

  /**
   * Hard delete image record
   * @param {string} imageId - Image ID
   * @returns {Promise<number>} - Number of deleted rows
   */
  async hardDeleteImage(imageId) {
    return await Images.destroy({
      where: { id: imageId },
    });
  }

  /**
   * Find image variants by image ID
   * @param {string} imageId - Image ID
   * @returns {Promise<Array>} - Array of variant records
   */
  async findVariantsByImageId(imageId) {
    return await ImageVariants.findAll({
      where: { image_id: imageId },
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
    });
  }

  /**
   * Create image variant record
   * @param {object} variantData - Variant data to insert
   * @returns {Promise<object>} - Created variant record
   */
  async createVariant(variantData) {
    const { id, imageId, variantType, bucketName, objectKey, fileSize, width, height } =
      variantData;

    return await ImageVariants.create({
      id,
      image_id: imageId,
      variant_type: variantType,
      bucket_name: bucketName,
      object_key: objectKey,
      file_size: fileSize,
      width,
      height,
    });
  }

  /**
   * Delete variants by image ID
   * @param {string} imageId - Image ID
   * @returns {Promise<number>} - Number of deleted rows
   */
  async deleteVariantsByImageId(imageId) {
    return await ImageVariants.destroy({
      where: { image_id: imageId },
    });
  }

  /**
   * Get primary image for entity
   * @param {string} entityType - Entity type
   * @param {string} entityId - Entity ID
   * @returns {Promise<object|null>} - Primary image or null
   */
  async getPrimaryImage(entityType, entityId) {
    return await Images.findOne({
      where: {
        entity_type: entityType,
        entity_id: entityId,
        is_primary: true,
        status: 'active',
      },
      attributes: [
        'id',
        'bucket_name',
        'object_key',
        'original_filename',
        'mime_type',
        'width',
        'height',
      ],
    });
  }

  /**
   * Update primary image for entity (set is_primary = false for others)
   * @param {string} entityType - Entity type
   * @param {string} entityId - Entity ID
   * @param {string} imageId - New primary image ID
   * @returns {Promise<void>}
   */
  async setPrimaryImage(entityType, entityId, imageId) {
    const transaction = await sequelize.transaction();

    try {
      // Use NULL for non-primary images so the unique_primary index only constrains true primaries.
      await Images.update(
        { is_primary: null },
        {
          where: {
            entity_type: entityType,
            entity_id: entityId,
            status: 'active',
          },
          transaction,
        }
      );

      // Set the specified image as primary
      await Images.update(
        { is_primary: true },
        {
          where: {
            id: imageId,
            entity_type: entityType,
            entity_id: entityId,
            status: 'active',
          },
          transaction,
        }
      );

      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  }

  /**
   * Count images for an entity
   * @param {string} entityType - Entity type
   * @param {string} entityId - Entity ID
   * @param {string} status - Image status (default: 'active')
   * @returns {Promise<number>} - Count of images
   */
  async countByEntity(entityType, entityId, status = 'active') {
    return await Images.count({
      where: {
        entity_type: entityType,
        entity_id: entityId,
        status: status,
      },
    });
  }

  /**
   * Get images (with variants) for a set of city IDs.
   *
   * @param {Array<string>} cityIds - Array of city UUIDs
   * @returns {Promise<Map<string, Array>>} Map<cityId, images[]>
   */
  async getCityImagesByCityIds(cityIds) {
    if (!cityIds || cityIds.length === 0) {
      return new Map();
    }

    const rows = await images.findAll({
      where: {
        entity_type: 'city',
        entity_id: {
          [Op.in]: cityIds,
        },
        status: 'active',
      },
      include: [
        {
          model: image_variants,
          as: 'image_variants',
        },
      ],
      order: [
        ['is_primary', 'DESC'],
        ['display_order', 'ASC'],
        ['uploaded_at', 'DESC'],
      ],
    });

    const byCityId = new Map();

    for (const row of rows) {
      const cityId = row.entity_id;
      const variants = (row.image_variants || []).map((variant) => ({
        id: variant.id,
        variantType: variant.variant_type,
        bucketName: variant.bucket_name,
        objectKey: variant.object_key,
        width: variant.width,
        height: variant.height,
      }));

      const imageDto = {
        id: row.id,
        bucketName: row.bucket_name,
        objectKey: row.object_key,
        width: row.width,
        height: row.height,
        isPrimary: !!row.is_primary,
        displayOrder: row.display_order,
        variants,
      };

      if (!byCityId.has(cityId)) {
        byCityId.set(cityId, []);
      }

      byCityId.get(cityId).push(imageDto);
    }

    return byCityId;
  }
}

module.exports = new ImageRepository();
