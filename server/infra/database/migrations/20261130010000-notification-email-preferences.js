'use strict';
const { addIndexIfMissing, createTableIfMissing } = require('../migration-utils/schema');

module.exports = {
  async up(queryInterface, Sequelize) {
    await createTableIfMissing(queryInterface, 'notification_preferences', {
      id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
      user_id: { type: Sequelize.UUID, allowNull: false },
      scope: {
        type: Sequelize.ENUM('transactional', 'optional', 'marketing', 'type'),
        allowNull: false,
      },
      preference_key: { type: Sequelize.STRING(100), allowNull: false, defaultValue: 'all' },
      channel: { type: Sequelize.ENUM('email'), allowNull: false, defaultValue: 'email' },
      enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });

    await addIndexIfMissing(
      queryInterface,
      'notification_preferences',
      ['user_id', 'scope', 'preference_key', 'channel'],
      { unique: true, name: 'notification_preference_unique' }
    );
    await addIndexIfMissing(queryInterface, 'notification_preferences', ['user_id'], {
      name: 'notification_preference_user_idx',
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('notification_preferences');
  },
};
