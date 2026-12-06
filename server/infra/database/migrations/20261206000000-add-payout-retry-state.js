'use strict';

const {
  addColumnIfMissing,
  addIndexIfMissing,
  columnExists,
  dropIndexIfExists,
} = require('../migration-utils/schema');

const STATUSES = ['pending', 'processing', 'paid', 'failed', 'cancelled', 'retry_scheduled'];
const STATUSES_WITHOUT_RETRY = STATUSES.filter((status) => status !== 'retry_scheduled');

/**
 * Split "the transfer attempt failed" from "the payout is unrecoverable".
 *
 * Transient provider rejections (notably `balance_insufficient`) now move the
 * payout to `retry_scheduled` with an attempt counter and a `next_retry_at`
 * backoff timestamp instead of the terminal `failed` state.
 *
 * Existing balance-related failures are backfilled so they get retried once
 * funds become available; every other failed payout stays terminal.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await addColumnIfMissing(queryInterface, 'payouts', 'attempt_count', {
      type: Sequelize.INTEGER,
      allowNull: false,
      defaultValue: 0,
      comment: 'Number of transfer attempts made for this payout',
    });

    await addColumnIfMissing(queryInterface, 'payouts', 'first_attempt_at', {
      type: Sequelize.DATE,
      allowNull: true,
    });

    await addColumnIfMissing(queryInterface, 'payouts', 'next_retry_at', {
      type: Sequelize.DATE,
      allowNull: true,
      comment: 'When a retry_scheduled payout becomes eligible for another attempt',
    });

    // Appending the value keeps the MySQL ENUM alteration in place.
    await queryInterface.changeColumn('payouts', 'status', {
      type: Sequelize.ENUM(...STATUSES),
      allowNull: false,
      defaultValue: 'pending',
    });

    await addIndexIfMissing(queryInterface, 'payouts', ['status', 'next_retry_at'], {
      name: 'idx_payouts_status_next_retry',
    });

    await queryInterface.sequelize.query(`
      UPDATE payouts
         SET status = 'retry_scheduled',
             attempt_count = GREATEST(attempt_count, 1),
             first_attempt_at = COALESCE(first_attempt_at, updated_at, created_at),
             next_retry_at = DATE_ADD(NOW(), INTERVAL 1 HOUR)
       WHERE status = 'failed'
         AND failure_code IN ('balance_insufficient', 'insufficient_funds')
    `);
  },

  async down(queryInterface, Sequelize) {
    // The old enum cannot represent scheduled retries.
    await queryInterface.sequelize.query(
      "UPDATE payouts SET status = 'pending' WHERE status = 'retry_scheduled'"
    );

    await dropIndexIfExists(queryInterface, 'payouts', 'idx_payouts_status_next_retry');

    await queryInterface.changeColumn('payouts', 'status', {
      type: Sequelize.ENUM(...STATUSES_WITHOUT_RETRY),
      allowNull: false,
      defaultValue: 'pending',
    });

    for (const column of ['next_retry_at', 'first_attempt_at', 'attempt_count']) {
      if (await columnExists(queryInterface, 'payouts', column)) {
        await queryInterface.removeColumn('payouts', column);
      }
    }
  },
};
