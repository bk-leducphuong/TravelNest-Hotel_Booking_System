const Sequelize = require('sequelize');
const { uuidv7 } = require('uuidv7');

module.exports = function (sequelize, DataTypes) {
  const NotificationPreference = sequelize.define(
    'notification_preferences',
    {
      id: {
        type: DataTypes.UUID,
        allowNull: false,
        primaryKey: true,
        defaultValue: () => uuidv7(),
      },
      user_id: {
        type: DataTypes.UUID,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      // transactional | optional | marketing are global channel policies;
      // `type` is a per-template override keyed by preference_key.
      scope: {
        type: DataTypes.ENUM('transactional', 'optional', 'marketing', 'type'),
        allowNull: false,
      },
      preference_key: {
        type: DataTypes.STRING(100),
        allowNull: false,
        defaultValue: 'all',
      },
      channel: {
        type: DataTypes.ENUM('email'),
        allowNull: false,
        defaultValue: 'email',
      },
      enabled: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true,
      },
      created_at: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: Sequelize.Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      updated_at: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: Sequelize.Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    },
    {
      sequelize,
      tableName: 'notification_preferences',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      indexes: [
        { name: 'PRIMARY', unique: true, using: 'BTREE', fields: [{ name: 'id' }] },
        {
          name: 'notification_preference_unique',
          unique: true,
          using: 'BTREE',
          fields: [
            { name: 'user_id' },
            { name: 'scope' },
            { name: 'preference_key' },
            { name: 'channel' },
          ],
        },
        {
          name: 'notification_preference_user_idx',
          using: 'BTREE',
          fields: [{ name: 'user_id' }],
        },
      ],
    }
  );

  return NotificationPreference;
};
