'use strict';

const { uuidv7 } = require('uuidv7');

/**
 * Correct the shared catalog-owner backfill from
 * 20261206010000-backfill-catalog-hotel-owners.
 *
 * Assigning ~12,600 hotels to one user makes `getUserWithContext` load every
 * hotel membership with its role, permissions and hotel on each authenticated
 * request, which OOM-killed the API.
 *
 * This migration:
 *  - keeps the payout owner (CATALOG_OWNER_EMAIL) only on hotels with a
 *    positive `hotel_owner_payable` balance (so actual test payables can use
 *    the connected account) and on their oldest pre-existing membership;
 *  - removes the rest of the shared memberships;
 *  - gives every remaining hotel its own isolated owner:
 *    `catalog+<hotel_id>@travelnest.local` with a primary-owner membership.
 *
 * Idempotent: already-split environments are left unchanged.
 *
 * Payout eligibility still requires a connected account per owner. The seeded
 * per-hotel owners intentionally have none; they are ownership placeholders
 * until a real owner claims the hotel and completes Stripe onboarding.
 */
module.exports = {
  async up(queryInterface) {
    const { sequelize } = queryInterface;
    const { QueryTypes } = sequelize;
    const ownerEmail = process.env.CATALOG_OWNER_EMAIL || 'bkleducphuong@gmail.com';

    const selectOne = async (sql, replacements = {}, transaction) => {
      const rows = await sequelize.query(sql, {
        replacements,
        transaction,
        type: QueryTypes.SELECT,
      });
      return rows[0] || null;
    };

    let role = await selectOne("SELECT id FROM roles WHERE name = 'owner' LIMIT 1");
    if (!role) {
      role = { id: uuidv7() };
      await sequelize.query(
        `INSERT INTO roles (id, name, description, created_at, updated_at)
         VALUES (:id, 'owner', 'Hotel owner', NOW(), NOW())`,
        { replacements: { id: role.id }, type: QueryTypes.INSERT }
      );
    }

    const payoutOwner = await selectOne(
      'SELECT id FROM users WHERE email = :email AND deleted_at IS NULL LIMIT 1',
      { email: ownerEmail }
    );

    await sequelize.transaction(async (transaction) => {
      await sequelize.query('DROP TEMPORARY TABLE IF EXISTS tmp_keep_hotels', { transaction });
      await sequelize.query(
        'CREATE TEMPORARY TABLE tmp_keep_hotels (hotel_id CHAR(36) PRIMARY KEY)',
        { transaction }
      );

      if (payoutOwner) {
        // Keep the payout owner's oldest membership (the original demo hotel).
        await sequelize.query(
          `INSERT IGNORE INTO tmp_keep_hotels (hotel_id)
           SELECT hotel_id
             FROM hotel_users
            WHERE user_id = :ownerId
              AND is_primary_owner = 1
            ORDER BY created_at ASC
            LIMIT 1`,
          { replacements: { ownerId: payoutOwner.id }, transaction }
        );
      }

      // Hotels with a real payable balance stay with the payout owner so the
      // existing owner-scoped Stripe account can settle them.
      await sequelize.query(
        `INSERT IGNORE INTO tmp_keep_hotels (hotel_id)
         SELECT a.owner_id
           FROM ledger_entries e
           JOIN ledger_accounts a ON a.id = e.ledger_account_id
          WHERE a.account_type = 'hotel_owner_payable'
          GROUP BY a.owner_id
         HAVING SUM(CASE WHEN e.direction = 'credit' THEN e.amount ELSE -e.amount END) > 0`,
        { transaction }
      );

      if (payoutOwner) {
        // Only now delete the shared memberships this owner should not keep.
        await sequelize.query(
          `DELETE hu
             FROM hotel_users hu
            WHERE hu.user_id = :ownerId
              AND hu.is_primary_owner = 1
              AND hu.hotel_id NOT IN (SELECT hotel_id FROM tmp_keep_hotels)`,
          { replacements: { ownerId: payoutOwner.id }, transaction }
        );
      }

      // One isolated owner per remaining hotel. Emails are deterministic so the
      // seeder and a re-run of this migration are idempotent.
      await sequelize.query(
        `INSERT INTO users (id, email, first_name, last_name, status, created_at, updated_at)
         SELECT UUID(), CONCAT('catalog+', h.id, '@travelnest.local'),
                'Catalog', 'Owner', 'active', NOW(), NOW()
           FROM hotels h
          WHERE NOT EXISTS (SELECT 1 FROM hotel_users hu WHERE hu.hotel_id = h.id)
            AND NOT EXISTS (
              SELECT 1 FROM users u
               WHERE u.email = CONCAT('catalog+', h.id, '@travelnest.local')
            )`,
        { transaction }
      );

      await sequelize.query(
        `INSERT INTO hotel_users
           (id, hotel_id, user_id, role_id, is_primary_owner, created_at, updated_at)
         SELECT UUID(), h.id, u.id, :roleId, 1, NOW(), NOW()
           FROM hotels h
           JOIN users u
             ON u.email = CONCAT('catalog+', h.id, '@travelnest.local')
            AND u.deleted_at IS NULL
          WHERE NOT EXISTS (SELECT 1 FROM hotel_users hu WHERE hu.hotel_id = h.id)`,
        { replacements: { roleId: role.id }, transaction }
      );

      await sequelize.query('DROP TEMPORARY TABLE IF EXISTS tmp_keep_hotels', { transaction });
    });
  },

  async down() {
    // Deliberately irreversible: reverting to one owner for thousands of
    // hotels is the failure mode this migration exists to prevent.
  },
};
