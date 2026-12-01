'use strict';

const {
  addIndexIfMissing,
  dropIndexIfExists,
  tableExists,
} = require('../migration-utils/schema');

/**
 * Align notification schemas that were created by an earlier revision of the
 * foundation migration.
 *
 * The quarantine/dead-letter table was removed from the Node notification
 * design (failures are parked on the inbound/delivery rows themselves), but an
 * early revision of 20261130000000 still created it. The foundation migration
 * no longer creates it; this cleanup removes it from databases that already ran
 * that revision. It also adds the recipient index used by notification queries.
 *
 * The table is obsolete and has no model or runtime reader. Its removal is
 * intentionally irreversible: `down` does not recreate it.
 */
module.exports = {
  async up(queryInterface) {
    if (await tableExists(queryInterface, 'notification_dead_letters')) {
      await queryInterface.dropTable('notification_dead_letters');
    }

    await addIndexIfMissing(queryInterface, 'notification_deliveries', ['recipient_id'], {
      name: 'notification_delivery_recipient_idx',
    });
  },

  async down(queryInterface) {
    await dropIndexIfExists(
      queryInterface,
      'notification_deliveries',
      'notification_delivery_recipient_idx'
    );
  },
};
