const Sequelize = require('sequelize');
const { uuidv7 } = require('uuidv7');

module.exports = function (sequelize, DataTypes) {
  const NotificationDelivery = sequelize.define(
    'notification_deliveries',
    {
      id: {
        type: DataTypes.UUID,
        allowNull: false,
        primaryKey: true,
        defaultValue: () => uuidv7(),
      },
      // Stable identity of this logical delivery (notification/channel or email
      // event/recipient/channel). Prevents duplicate sends across retries.
      delivery_key: {
        type: DataTypes.STRING(255),
        allowNull: false,
        unique: 'notification_delivery_key_unique',
      },
      notification_id: {
        type: DataTypes.UUID,
        allowNull: true,
        references: { model: 'notifications', key: 'id' },
        onDelete: 'CASCADE',
        onUpdate: 'CASCADE',
      },
      recipient_id: {
        type: DataTypes.UUID,
        allowNull: true,
        references: { model: 'users', key: 'id' },
        onDelete: 'SET NULL',
        onUpdate: 'CASCADE',
      },
      recipient_address: {
        type: DataTypes.STRING(255),
        allowNull: true,
        comment: 'Email address for email deliveries',
      },
      channel: {
        type: DataTypes.ENUM('in_app', 'email'),
        allowNull: false,
      },
      template_key: {
        type: DataTypes.STRING(100),
        allowNull: false,
      },
      template_version: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },
      locale: {
        type: DataTypes.STRING(5),
        allowNull: false,
        defaultValue: 'en',
      },
      status: {
        type: DataTypes.ENUM('pending', 'processing', 'retry', 'completed', 'dead', 'cancelled'),
        allowNull: false,
        defaultValue: 'pending',
      },
      payload: {
        type: DataTypes.JSON,
        allowNull: true,
        comment: 'Rendered content pinned at creation time; never re-rendered on retry',
      },
      attempt_count: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      available_at: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: Sequelize.Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      lease_owner: {
        type: DataTypes.STRING(100),
        allowNull: true,
      },
      lease_expires_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      last_error: {
        type: DataTypes.TEXT,
        allowNull: true,
      },
      accepted_at: {
        type: DataTypes.DATE,
        allowNull: true,
        comment: 'When the transport accepted the message (not proof of client receipt)',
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
      tableName: 'notification_deliveries',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      indexes: [
        {
          name: 'PRIMARY',
          unique: true,
          using: 'BTREE',
          fields: [{ name: 'id' }],
        },
        {
          name: 'notification_delivery_key_unique',
          unique: true,
          using: 'BTREE',
          fields: [{ name: 'delivery_key' }],
        },
        {
          name: 'notification_delivery_due_idx',
          using: 'BTREE',
          fields: [{ name: 'status' }, { name: 'available_at' }],
        },
        {
          name: 'notification_delivery_lease_idx',
          using: 'BTREE',
          fields: [{ name: 'status' }, { name: 'lease_expires_at' }],
        },
        {
          name: 'notification_delivery_notification_idx',
          using: 'BTREE',
          fields: [{ name: 'notification_id' }],
        },
      ],
    }
  );

  return NotificationDelivery;
};
