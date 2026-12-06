'use strict';

const { uuidv7 } = require('uuidv7');

/**
 * Assign every hotel without a `hotel_users` row to one shared catalog owner
 * and make that owner's payout-ready connected account owner-scoped.
 *
 * Why: the seeded catalog creates ~12,600 bookable hotels with no ownership
 * rows, while payouts require a primary owner. The shared demo owner is
 * configurable via CATALOG_OWNER_EMAIL (default: the production demo owner).
 *
 * This is a financial data backfill, so:
 *  - production refuses to run while k6 load-test bookings still have captured
 *    payments (run `make loadtest-cleanup` first);
 *  - the connected account's previous hotel_id is stored in its metadata so the
 *    account scope can be restored.
 *
 * Memberships created here are not removed by `down`; deleting 12k ownership
 * rows automatically is riskier than leaving them for a deliberate manual undo.
 */
module.exports = {
  async up(queryInterface) {
    const { sequelize } = queryInterface;
    const { QueryTypes } = sequelize;
    const ownerEmail = process.env.CATALOG_OWNER_EMAIL || 'bkleducphuong@gmail.com';

    const selectOne = async (sql, replacements = {}) => {
      const rows = await sequelize.query(sql, {
        replacements,
        type: QueryTypes.SELECT,
      });
      return rows[0] || null;
    };

    if (process.env.NODE_ENV === 'production') {
      const [{ count } = { count: 0 }] = await sequelize.query(
        `SELECT COUNT(*) AS count
           FROM bookings b
           JOIN transactions t
             ON t.booking_id = b.id
            AND t.status = 'completed'
            AND t.transaction_type = 'payment'
          WHERE b.special_requests LIKE 'k6 load test%'
            AND NOT EXISTS (SELECT 1 FROM payout_items pi WHERE pi.booking_id = b.id)
            AND NOT EXISTS (SELECT 1 FROM payouts p WHERE p.transaction_id = t.id)`,
        { type: QueryTypes.SELECT }
      );

      if (Number(count) > 0) {
        throw new Error(
          `Refusing to backfill catalog owners: ${count} k6 load-test booking(s) ` +
            'still have captured payments. Run `make loadtest-cleanup` first.'
        );
      }
    }

    let role = await selectOne("SELECT id FROM roles WHERE name = 'owner' LIMIT 1");
    if (!role) {
      role = { id: uuidv7() };
      await sequelize.query(
        `INSERT INTO roles (id, name, description, created_at, updated_at)
         VALUES (:id, 'owner', 'Hotel owner', NOW(), NOW())`,
        { replacements: { id: role.id }, type: QueryTypes.INSERT }
      );
    }

    let owner = await selectOne(
      'SELECT id FROM users WHERE email = :email AND deleted_at IS NULL LIMIT 1',
      { email: ownerEmail }
    );

    if (!owner) {
      if (process.env.NODE_ENV === 'production') {
        throw new Error(
          `Catalog owner ${ownerEmail} does not exist. Set CATALOG_OWNER_EMAIL to an existing owner.`
        );
      }

      owner = { id: uuidv7() };
      await sequelize.query(
        `INSERT INTO users (id, email, first_name, last_name, status, created_at, updated_at)
         VALUES (:id, :email, 'Hotel', 'Owner', 'active', NOW(), NOW())`,
        { replacements: { id: owner.id, email: ownerEmail }, type: QueryTypes.INSERT }
      );
    }

    await sequelize.query(
      `INSERT INTO hotel_users
         (id, hotel_id, user_id, role_id, is_primary_owner, created_at, updated_at)
       SELECT UUID(), h.id, :ownerId, :roleId, 1, NOW(), NOW()
         FROM hotels h
        WHERE NOT EXISTS (
          SELECT 1 FROM hotel_users hu WHERE hu.hotel_id = h.id
        )`,
      {
        replacements: { ownerId: owner.id, roleId: role.id },
        type: QueryTypes.INSERT,
      }
    );

    // An owner-scoped account (hotel_id NULL) is reusable for every hotel the
    // owner has. Do not create a duplicate if one already exists.
    const ownerScoped = await selectOne(
      `SELECT id
         FROM connected_payment_accounts
        WHERE user_id = :ownerId
          AND hotel_id IS NULL
          AND payouts_enabled = 1
          AND onboarding_status = 'completed'
          AND deleted_at IS NULL
        LIMIT 1`,
      { ownerId: owner.id }
    );

    if (!ownerScoped) {
      const account = await selectOne(
        `SELECT id
           FROM connected_payment_accounts
          WHERE user_id = :ownerId
            AND hotel_id IS NOT NULL
            AND payouts_enabled = 1
            AND onboarding_status = 'completed'
            AND deleted_at IS NULL
          ORDER BY is_default DESC, updated_at DESC
          LIMIT 1`,
        { ownerId: owner.id }
      );

      if (account) {
        // Two statements keep the metadata capture independent of MySQL's
        // left-to-right SET evaluation order.
        await sequelize.query(
          `UPDATE connected_payment_accounts
              SET metadata = JSON_SET(
                    COALESCE(metadata, JSON_OBJECT()),
                    '$.catalog_owner_backfill',
                    JSON_OBJECT('original_hotel_id', hotel_id)
                  )
            WHERE id = :accountId`,
          { replacements: { accountId: account.id }, type: QueryTypes.UPDATE }
        );
        await sequelize.query(
          `UPDATE connected_payment_accounts
              SET hotel_id = NULL, updated_at = NOW()
            WHERE id = :accountId`,
          { replacements: { accountId: account.id }, type: QueryTypes.UPDATE }
        );
      }
    }
  },

  async down(queryInterface) {
    const { sequelize } = queryInterface;
    const { QueryTypes } = sequelize;
    const ownerEmail = process.env.CATALOG_OWNER_EMAIL || 'bkleducphuong@gmail.com';

    const owner = await sequelize
      .query('SELECT id FROM users WHERE email = :email LIMIT 1', {
        replacements: { email: ownerEmail },
        type: QueryTypes.SELECT,
      })
      .then((rows) => rows[0] || null);

    if (!owner) return;

    await sequelize.query(
      `UPDATE connected_payment_accounts
          SET hotel_id = JSON_UNQUOTE(
                JSON_EXTRACT(metadata, '$.catalog_owner_backfill.original_hotel_id')
              ),
              updated_at = NOW()
        WHERE user_id = :ownerId
          AND hotel_id IS NULL
          AND JSON_EXTRACT(metadata, '$.catalog_owner_backfill.original_hotel_id') IS NOT NULL`,
      { replacements: { ownerId: owner.id }, type: QueryTypes.UPDATE }
    );

    await sequelize.query(
      `UPDATE connected_payment_accounts
          SET metadata = JSON_REMOVE(metadata, '$.catalog_owner_backfill')
        WHERE user_id = :ownerId
          AND JSON_EXTRACT(metadata, '$.catalog_owner_backfill') IS NOT NULL`,
      { replacements: { ownerId: owner.id }, type: QueryTypes.UPDATE }
    );
  },
};
