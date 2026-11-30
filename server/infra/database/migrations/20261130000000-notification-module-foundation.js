'use strict';
const {
  addColumnIfMissing,
  addIndexIfMissing,
  createTableIfMissing,
} = require('../migration-utils/schema');

const OLD_NOTIFICATION_TYPES = [
  'booking_new',
  'booking_confirmed',
  'booking_cancelled',
  'booking_completed',
  'booking_status_update',
  'booking_expired',
  'payment_success',
  'payment_failed',
  'payment_refund',
  'payout_completed',
  'payout_failed',
  'review_new',
  'review_response',
  'message_new',
  'system_alert',
  'promotion',
  'account_update',
];

const NEW_NOTIFICATION_TYPES = [
  ...OLD_NOTIFICATION_TYPES,
  'refund_failed',
  'check_in_reminder',
  'payment_due_reminder',
  'cancellation_request_received',
  'cancellation_request_decided',
];

const OLD_RELATED_ENTITY_TYPES = [
  'booking',
  'payment',
  'transaction',
  'review',
  'hotel',
  'room',
  'user',
  'refund',
  'payout',
];

const NEW_RELATED_ENTITY_TYPES = [...OLD_RELATED_ENTITY_TYPES, 'cancellation_request'];

module.exports = {
  async up(queryInterface, Sequelize) {
    // Additive inbox metadata. Legacy rows keep NULL values.
    await addColumnIfMissing(queryInterface, 'notifications', 'template_key', {
      type: Sequelize.STRING(100),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'notifications', 'template_version', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'notifications', 'locale', {
      type: Sequelize.STRING(5),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'notifications', 'deduplication_key', {
      type: Sequelize.STRING(255),
      allowNull: true,
    });
    await addIndexIfMissing(queryInterface, 'notifications', ['deduplication_key'], {
      unique: true,
      name: 'notification_deduplication_key_unique',
    });

    // Widen the classification enums for the new product types.
    await queryInterface.changeColumn('notifications', 'notification_type', {
      type: Sequelize.ENUM(...NEW_NOTIFICATION_TYPES),
      allowNull: false,
    });
    await queryInterface.changeColumn('notifications', 'related_entity_type', {
      type: Sequelize.ENUM(...NEW_RELATED_ENTITY_TYPES),
      allowNull: true,
    });

    await addColumnIfMissing(queryInterface, 'users', 'preferred_locale', {
      type: Sequelize.STRING(5),
      allowNull: true,
    });

    // Durable ingestion receipt: one row per (consumer, source event).
    await createTableIfMissing(queryInterface, 'notification_event_receipts', {
      id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
      consumer_key: { type: Sequelize.STRING(100), allowNull: false },
      source_event_id: { type: Sequelize.STRING(255), allowNull: false },
      event_type: { type: Sequelize.STRING(100), allowNull: true },
      occurred_at: { type: Sequelize.DATE, allowNull: true },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });
    await addIndexIfMissing(
      queryInterface,
      'notification_event_receipts',
      ['consumer_key', 'source_event_id'],
      { unique: true, name: 'notification_event_receipt_unique' }
    );
    await addIndexIfMissing(queryInterface, 'notification_event_receipts', ['created_at'], {
      name: 'notification_event_receipt_created_idx',
    });

    // Durable delivery outbox. Delivery intent commits with inbox rows.
    await createTableIfMissing(queryInterface, 'notification_deliveries', {
      id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
      delivery_key: { type: Sequelize.STRING(255), allowNull: false },
      notification_id: { type: Sequelize.UUID, allowNull: true },
      recipient_id: { type: Sequelize.UUID, allowNull: true },
      recipient_address: { type: Sequelize.STRING(255), allowNull: true },
      channel: { type: Sequelize.ENUM('in_app', 'email'), allowNull: false },
      template_key: { type: Sequelize.STRING(100), allowNull: false },
      template_version: { type: Sequelize.INTEGER, allowNull: false },
      locale: { type: Sequelize.STRING(5), allowNull: false, defaultValue: 'en' },
      status: {
        type: Sequelize.ENUM('pending', 'processing', 'retry', 'completed', 'dead', 'cancelled'),
        allowNull: false,
        defaultValue: 'pending',
      },
      payload: { type: Sequelize.JSON, allowNull: true },
      attempt_count: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      available_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      lease_owner: { type: Sequelize.STRING(100), allowNull: true },
      lease_expires_at: { type: Sequelize.DATE, allowNull: true },
      last_error: { type: Sequelize.TEXT, allowNull: true },
      accepted_at: { type: Sequelize.DATE, allowNull: true },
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
    await addIndexIfMissing(queryInterface, 'notification_deliveries', ['delivery_key'], {
      unique: true,
      name: 'notification_delivery_key_unique',
    });
    await addIndexIfMissing(queryInterface, 'notification_deliveries', ['status', 'available_at'], {
      name: 'notification_delivery_due_idx',
    });
    await addIndexIfMissing(
      queryInterface,
      'notification_deliveries',
      ['status', 'lease_expires_at'],
      { name: 'notification_delivery_lease_idx' }
    );
    await addIndexIfMissing(queryInterface, 'notification_deliveries', ['notification_id'], {
      name: 'notification_delivery_notification_idx',
    });

    // Durable local handoff for domain events (booking/review/payment).
    await createTableIfMissing(queryInterface, 'notification_inbound_events', {
      id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
      event_key: { type: Sequelize.STRING(255), allowNull: false },
      event_type: { type: Sequelize.STRING(100), allowNull: false },
      payload: { type: Sequelize.JSON, allowNull: false },
      processed_at: { type: Sequelize.DATE, allowNull: true },
      attempt_count: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      available_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
      lease_owner: { type: Sequelize.STRING(100), allowNull: true },
      lease_expires_at: { type: Sequelize.DATE, allowNull: true },
      last_error: { type: Sequelize.TEXT, allowNull: true },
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
    await addIndexIfMissing(queryInterface, 'notification_inbound_events', ['event_key'], {
      unique: true,
      name: 'notification_inbound_event_key_unique',
    });
    await addIndexIfMissing(
      queryInterface,
      'notification_inbound_events',
      ['processed_at', 'available_at'],
      { name: 'notification_inbound_due_idx' }
    );

    // Inspectable quarantine for permanent event failures.
    await createTableIfMissing(queryInterface, 'notification_dead_letters', {
      id: { type: Sequelize.UUID, primaryKey: true, allowNull: false },
      consumer_key: { type: Sequelize.STRING(100), allowNull: false },
      subject: { type: Sequelize.STRING(150), allowNull: true },
      source_event_id: { type: Sequelize.STRING(255), allowNull: true },
      event_type: { type: Sequelize.STRING(100), allowNull: true },
      payload: { type: Sequelize.JSON, allowNull: true },
      reason: { type: Sequelize.TEXT, allowNull: false },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('CURRENT_TIMESTAMP'),
      },
    });
    await addIndexIfMissing(queryInterface, 'notification_dead_letters', ['created_at'], {
      name: 'notification_dead_letter_created_idx',
    });
    await addIndexIfMissing(
      queryInterface,
      'notification_dead_letters',
      ['consumer_key', 'source_event_id'],
      { name: 'notification_dead_letter_event_idx' }
    );
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.dropTable('notification_dead_letters');
    await queryInterface.dropTable('notification_inbound_events');
    await queryInterface.dropTable('notification_deliveries');
    await queryInterface.dropTable('notification_event_receipts');

    await queryInterface.removeColumn('users', 'preferred_locale');

    await queryInterface.removeIndex('notifications', 'notification_deduplication_key_unique');
    for (const column of ['deduplication_key', 'locale', 'template_version', 'template_key']) {
      await queryInterface.removeColumn('notifications', column);
    }

    await queryInterface.changeColumn('notifications', 'notification_type', {
      type: Sequelize.ENUM(...OLD_NOTIFICATION_TYPES),
      allowNull: false,
    });
    await queryInterface.changeColumn('notifications', 'related_entity_type', {
      type: Sequelize.ENUM(...OLD_RELATED_ENTITY_TYPES),
      allowNull: true,
    });
  },
};
