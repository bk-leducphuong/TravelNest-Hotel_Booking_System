require('dotenv').config({
  path: `.env.${process.env.NODE_ENV}`,
});

const { Op } = require('sequelize');

const db = require('../../models');
const sequelize = require('../../config/database.config');

const DEFAULT_OWNER_EMAIL = process.env.CATALOG_OWNER_EMAIL || 'bkleducphuong@gmail.com';
const BATCH_SIZE = 500;

/**
 * Give every ownerless hotel the shared catalog owner.
 *
 * The fast seed pipeline creates ~12,600 hotels but only `hotel_staff.seed.js`
 * assigns a human owner, to a single hotel. Payout generation needs a primary
 * owner for every bookable hotel, so this seeder closes that gap and is safe to
 * re-run.
 *
 * It also promotes the owner's payout-ready connected account to owner-scoped
 * (`hotel_id = NULL`) so the account can receive payouts for every hotel the
 * owner holds. The original hotel id is stored in account metadata for rollback.
 */
async function seedCatalogOwners(options = {}) {
  const email = options.email || DEFAULT_OWNER_EMAIL;

  console.log('🌱 Starting catalog hotel owner seeding...');
  console.log(`👤 Catalog owner: ${email}`);

  const [ownerRole] = await db.roles.findOrCreate({
    where: { name: 'owner' },
    defaults: { description: 'Hotel owner' },
  });

  const [owner, created] = await db.users.findOrCreate({
    where: { email },
    defaults: {
      email,
      first_name: 'Hotel',
      last_name: 'Owner',
      status: 'active',
    },
  });

  if (created) {
    console.log('   ℹ️  Created the catalog owner user without a login account.');
  }

  const [hotels, memberships] = await Promise.all([
    db.hotels.findAll({ attributes: ['id'], raw: true }),
    db.hotel_users.findAll({ attributes: ['hotel_id'], raw: true }),
  ]);

  const claimed = new Set(memberships.map((membership) => membership.hotel_id));
  const rows = hotels
    .filter((hotel) => !claimed.has(hotel.id))
    .map((hotel) => ({
      hotel_id: hotel.id,
      user_id: owner.id,
      role_id: ownerRole.id,
      is_primary_owner: true,
    }));

  for (let index = 0; index < rows.length; index += BATCH_SIZE) {
    await db.hotel_users.bulkCreate(rows.slice(index, index + BATCH_SIZE), {
      ignoreDuplicates: true,
    });
  }

  let ownerScopedAccount = await db.connected_payment_accounts.findOne({
    where: {
      user_id: owner.id,
      hotel_id: null,
      payouts_enabled: true,
      onboarding_status: 'completed',
      deleted_at: null,
    },
  });

  if (!ownerScopedAccount) {
    const account = await db.connected_payment_accounts.findOne({
      where: {
        user_id: owner.id,
        hotel_id: { [Op.ne]: null },
        payouts_enabled: true,
        onboarding_status: 'completed',
        deleted_at: null,
      },
      order: [
        ['is_default', 'DESC'],
        ['updated_at', 'DESC'],
      ],
    });

    if (account) {
      const metadata = {
        ...(account.metadata || {}),
        catalog_owner_backfill: {
          original_hotel_id: account.hotel_id,
        },
      };
      await account.update({ metadata });
      await account.update({ hotel_id: null });
      ownerScopedAccount = account;
      console.log(`   ✓ Promoted connected account ${account.id} to owner-scoped`);
    }
  }

  console.log(`   ✓ Assigned ${rows.length} ownerless hotel(s) to ${email}`);
  console.log(
    `   ${ownerScopedAccount ? '✓' : '⚠️ '} Owner-scoped payout account: ${
      ownerScopedAccount ? ownerScopedAccount.provider_account_id : 'none yet'
    }`
  );
  console.log('🎉 Catalog hotel owner seeding complete.');

  return {
    ownerId: owner.id,
    email,
    assigned: rows.length,
    ownerScopedAccountId: ownerScopedAccount ? ownerScopedAccount.id : null,
  };
}

if (require.main === module) {
  (async () => {
    try {
      await sequelize.authenticate();
      console.log('✅ Database connection established');

      await seedCatalogOwners();

      await db.sequelize.close();
      console.log('✅ Database connection closed');
      process.exit(0);
    } catch (error) {
      console.error('❌ Seeding failed:', error);
      process.exit(1);
    }
  })();
}

module.exports = {
  seedCatalogOwners,
  DEFAULT_OWNER_EMAIL,
};
