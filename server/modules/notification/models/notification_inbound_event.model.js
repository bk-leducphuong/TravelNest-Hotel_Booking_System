const Sequelize = require('sequelize');
const { uuidv7 } = require('uuidv7');

module.exports = function (sequelize, DataTypes) {
  const NotificationInboundEvent = sequelize.define(
    'notification_inbound_events',
    {
      id: {
        type: DataTypes.UUID,
        allowNull: false,
        primaryKey: true,
        defaultValue: () => uuidv7(),
      },
      event_key: {
        type: DataTypes.STRING(255),
        allowNull: false,
        unique: 'notification_inbound_event_key_unique',
      },
      event_type: {
        type: DataTypes.STRING(100),
        allowNull: false,
      },
      payload: {
        type: DataTypes.JSON,
        allowNull: false,
      },
      processed_at: {
        type: DataTypes.DATE,
        allowNull: true,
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
      tableName: 'notification_inbound_events',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      indexes: [
        { name: 'PRIMARY', unique: true, using: 'BTREE', fields: [{ name: 'id' }] },
        {
          name: 'notification_inbound_event_key_unique',
          unique: true,
          using: 'BTREE',
          fields: [{ name: 'event_key' }],
        },
        {
          name: 'notification_inbound_due_idx',
          using: 'BTREE',
          fields: [{ name: 'processed_at' }, { name: 'available_at' }],
        },
      ],
    }
  );

  return NotificationInboundEvent;
};
