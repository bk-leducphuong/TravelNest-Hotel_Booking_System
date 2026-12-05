'use strict';

const {
  addColumnIfMissing,
  addIndexIfMissing,
  dropIndexIfExists,
} = require('../migration-utils/schema');

const ENTITY_TYPES = ['hotel', 'user_avatar', 'room', 'review', 'city', 'country'];
const ENTITY_TYPES_WITH_CONVERSATION = [...ENTITY_TYPES, 'conversation'];

/**
 * Every media upload now shares one processing pipeline. `processing_profile`
 * selects the worker output:
 *   entity       -> original + medium_webp variant
 *   attachment   -> chat image, original + medium_webp variant
 *   join_avif    -> original converted to AVIF
 *   avatar_avif  -> stable user avatar converted to AVIF
 *
 * Chat attachments need `conversation` as an image entity type.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.changeColumn('images', 'entity_type', {
      type: Sequelize.ENUM(...ENTITY_TYPES_WITH_CONVERSATION),
      allowNull: false,
    });

    await addColumnIfMissing(queryInterface, 'images', 'processing_profile', {
      type: Sequelize.STRING(32),
      allowNull: false,
      defaultValue: 'entity',
    });

    await addIndexIfMissing(
      queryInterface,
      'images',
      ['processing_profile', 'status', 'uploaded_at'],
      { name: 'idx_media_profile_status' }
    );
  },

  async down(queryInterface, Sequelize) {
    // Conversation images cannot exist in the old enum.
    await queryInterface.bulkDelete('images', { entity_type: 'conversation' });

    await dropIndexIfExists(queryInterface, 'images', 'idx_media_profile_status');

    await queryInterface.removeColumn('images', 'processing_profile');

    await queryInterface.changeColumn('images', 'entity_type', {
      type: Sequelize.ENUM(...ENTITY_TYPES),
      allowNull: false,
    });
  },
};
