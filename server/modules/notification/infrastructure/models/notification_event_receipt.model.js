const Sequelize = require('sequelize');
const { uuidv7 } = require('uuidv7');

module.exports = function (sequelize, DataTypes) {
  const NotificationEventReceipt = sequelize.define(
    'notification_event_receipts',
    {
      id: {
        type: DataTypes.UUID,
        allowNull: false,
        primaryKey: true,
        defaultValue: () => uuidv7(),
      },
      consumer_key: {
        type: DataTypes.STRING(100),
        allowNull: false,
      },
      source_event_id: {
        type: DataTypes.STRING(255),
        allowNull: false,
      },
      event_type: {
        type: DataTypes.STRING(100),
        allowNull: true,
      },
      occurred_at: {
        type: DataTypes.DATE,
        allowNull: true,
      },
      created_at: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: Sequelize.Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    },
    {
      sequelize,
      tableName: 'notification_event_receipts',
      timestamps: false,
      indexes: [
        {
          name: 'PRIMARY',
          unique: true,
          using: 'BTREE',
          fields: [{ name: 'id' }],
        },
        {
          name: 'notification_event_receipt_unique',
          unique: true,
          using: 'BTREE',
          fields: [{ name: 'consumer_key' }, { name: 'source_event_id' }],
        },
        {
          name: 'notification_event_receipt_created_idx',
          using: 'BTREE',
          fields: [{ name: 'created_at' }],
        },
      ],
    }
  );

  return NotificationEventReceipt;
};
