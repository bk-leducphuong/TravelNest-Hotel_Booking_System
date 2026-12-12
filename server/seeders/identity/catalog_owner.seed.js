require('dotenv').config({
  path: `.env.${process.env.NODE_ENV}`,
});

const db = require('../../platform/database/index');
const sequelize = require('../../platform/database/connection');

/**
 * Give every ownerless hotel its own isolated catalog owner.
 *
 * The fast seed pipeline creates ~12,600 hotels but only assigns a human owner
 * to one hotel. One shared owner for the whole catalog is not safe: the auth
 * context eagerly loads every hotel membership with its role and permissions,
 * so a single 12k-hotel user OOM-kills the API.
 *
 * Each owner is `catalog+<hotel_id>@travelnest.local` with a primary-owner
 * membership. They are ownership placeholders, not login accounts; a real owner
 * claims the hotel and completes Stripe onboarding to become payout-ready.
 *
 * Idempotent and safe to re-run.
 */
async function seedCatalogOwners() {
  console.log('🌱 Starting per-hotel catalog owner seeding...');

  const [ownerRole] = await db.roles.findOrCreate({
    where: { name: 'owner' },
    defaults: { description: 'Hotel owner' },
  });

  const countQuery = `SELECT COUNT(*) AS count
       FROM hotels h
      WHERE NOT EXISTS (SELECT 1 FROM hotel_users hu WHERE hu.hotel_id = h.id)`;
  const userCountQuery =
    "SELECT COUNT(*) AS count FROM users WHERE email LIKE 'catalog+%@travelnest.local'";

  const [beforeRows] = await sequelize.query(countQuery);
  const ownerlessBefore = Number(beforeRows[0].count) || 0;
  const [beforeUserRows] = await sequelize.query(userCountQuery);
  const usersBefore = Number(beforeUserRows[0].count) || 0;

  await sequelize.query(
    `INSERT INTO users (id, email, first_name, last_name, status, created_at, updated_at)
     SELECT UUID(), CONCAT('catalog+', h.id, '@travelnest.local'),
            'Catalog', 'Owner', 'active', NOW(), NOW()
       FROM hotels h
      WHERE NOT EXISTS (SELECT 1 FROM hotel_users hu WHERE hu.hotel_id = h.id)
        AND NOT EXISTS (
          SELECT 1 FROM users u
           WHERE u.email = CONCAT('catalog+', h.id, '@travelnest.local')
        )`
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
    { replacements: { roleId: ownerRole.id } }
  );

  const [afterRows] = await sequelize.query(countQuery);
  const ownerlessAfter = Number(afterRows[0].count) || 0;
  const [afterUserRows] = await sequelize.query(userCountQuery);
  const usersAfter = Number(afterUserRows[0].count) || 0;

  const createdUsers = Math.max(0, usersAfter - usersBefore);
  const createdMemberships = Math.max(0, ownerlessBefore - ownerlessAfter);

  console.log(
    `   ✓ ${ownerlessBefore} ownerless hotel(s); created ${createdUsers} owner user(s) ` +
      `and ${createdMemberships} membership(s)`
  );
  console.log(`   ✓ remaining ownerless hotels: ${ownerlessAfter}`);
  console.log('🎉 Per-hotel catalog owner seeding complete.');

  return {
    ownerlessBefore,
    ownerlessAfter,
    createdUsers,
    createdMemberships,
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

module.exports = { seedCatalogOwners };
