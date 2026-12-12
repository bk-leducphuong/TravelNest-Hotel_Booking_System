require('dotenv').config({
  path: `.env.${process.env.NODE_ENV}`,
});

const db = require('../../platform/database/index');
const sequelize = require('../../platform/database/connection');

// Import all seed functions
const { seedUsers } = require('../identity/user.seed');
const { seedAmenities } = require('../catalog/amenity.seed');
const { seedHotels } = require('../catalog/hotel.seed');
const { seedHotelAmenities } = require('../catalog/hotel_amenity.seed');
const { seedHotelPolicies } = require('../catalog/hotel_policy.seed');
const { seedHotelCancellationRules } = require('../catalog/hotel_cancellation_rule.seed');
const { seedNearbyPlaces } = require('../catalog/nearby_place.seed');
const { seedRooms } = require('../catalog/room.seed');
const { seedRoomAmenities } = require('../catalog/room_amenity.seed');
const { seedRoomInventory } = require('../inventory/room_inventory.seed');
// const { seedBookings } = require('../booking/booking.seed');
const { seedReviews } = require('../review/review.seed');
const { seedNotifications } = require('../notification/notification.seed');
const { seedPermissions } = require('../identity/permission.seed');
const { seedPromotions } = require('../promotion/promotion.seed');
const { seedHotelStaff } = require('../identity/hotel_staff.seed');
const { seedCatalogOwners } = require('../identity/catalog_owner.seed');
const { rebuildAllSnapshots } = require('../catalog/hotel_search_snapshot.seed');
const { seedCountries } = require('../catalog/country.seed');
const { seedCities } = require('../catalog/city.seed');
const { seedDestinations } = require('../catalog/destinations.seed');
const { seedImages } = require('./images');

// Parse command-line arguments
function parseArgs() {
  const args = process.argv.slice(2);
  const options = {
    clearExisting: args.includes('--clear'),
    skipImages: args.includes('--skip-images'),
    skipSnapshots: args.includes('--skip-snapshots'),
    skipPromotions: args.includes('--skip-promotions'),
    skipKeycloak: args.includes('--skip-keycloak'),
    quick: args.includes('--quick'), // Reduced counts for faster seeding
  };
  return options;
}

// Print banner
function printBanner() {
  console.log('\n' + '='.repeat(80));
  console.log('  DATABASE SEEDING - ALL TABLES');
  console.log('  Running all seeders in correct dependency order');
  console.log('='.repeat(80) + '\n');
}

// Print summary
function printSummary(results, startTime, endTime) {
  console.log('\n' + '='.repeat(80));
  console.log('  SEEDING SUMMARY');
  console.log('='.repeat(80));
  console.log(`Total Duration: ${((endTime - startTime) / 1000).toFixed(2)}s\n`);

  console.log('Status by Seeder:');
  results.forEach((result) => {
    const status = result.success ? '✅' : '❌';
    const time = result.duration ? ` (${result.duration.toFixed(2)}s)` : '';
    console.log(`  ${status} ${result.name}${time}`);
    if (!result.success && result.error) {
      console.log(`     Error: ${result.error}`);
    }
  });

  const successCount = results.filter((r) => r.success).length;
  const failCount = results.filter((r) => !r.success).length;

  console.log(`\nTotal: ${successCount} successful, ${failCount} failed`);
  console.log('='.repeat(80) + '\n');
}

// Execute a seeder with error handling and timing
async function executeSeed(name, seedFn, options = {}) {
  const startTime = Date.now();
  console.log(`\n${'─'.repeat(80)}`);
  console.log(`🌱 Seeding: ${name}`);
  console.log(`${'─'.repeat(80)}`);

  try {
    await seedFn(options);
    const duration = (Date.now() - startTime) / 1000;
    console.log(`✅ ${name} completed in ${duration.toFixed(2)}s`);
    return { name, success: true, duration };
  } catch (error) {
    const duration = (Date.now() - startTime) / 1000;
    console.error(`❌ ${name} failed:`, error.message);
    return { name, success: false, duration, error: error.message };
  }
}

// Main seeding function
async function seedAll() {
  const startTime = Date.now();
  const options = parseArgs();

  printBanner();

  // Display options
  if (options.clearExisting) {
    console.log('⚠️  --clear flag detected: Will clear existing data before seeding');
  }
  if (options.skipImages) {
    console.log('⚠️  --skip-images flag detected: Skipping image seeding');
  }
  if (options.skipSnapshots) {
    console.log('⚠️  --skip-snapshots flag detected: Skipping search snapshot generation');
  }
  if (options.quick) {
    console.log('⚠️  --quick flag detected: Using reduced counts for faster seeding');
  }
  console.log('');

  const results = [];

  try {
    // Test database connection
    await sequelize.authenticate();
    console.log('✅ Database connection established\n');

    // 0. Seed Countries (Vietnam only)
    results.push(
      await executeSeed('Countries (Vietnam)', seedCountries, {
        clearExisting: options.clearExisting,
      })
    );

    // 1. Seed Cities (Vietnam only; depends on Countries)
    results.push(
      await executeSeed('Cities (Vietnam)', seedCities, {
        clearExisting: options.clearExisting,
      })
    );

    // 2. Seed Destinations (depends on Countries + Cities)
    results.push(
      await executeSeed('Destinations', seedDestinations, {
        clearExisting: options.clearExisting,
      })
    );

    // 3. Seed Users (creates roles first)
    results.push(
      await executeSeed('Users', seedUsers, {
        userCount: options.quick ? 20 : 50,
        managerCount: options.quick ? 5 : 10,
        staffCount: options.quick ? 10 : 20,
        clearExisting: options.clearExisting,
      })
    );

    // 4. Seed Amenities (standalone)
    results.push(
      await executeSeed('Amenities', seedAmenities, {
        clearExisting: options.clearExisting,
      })
    );

    // 4. Seed Hotels (depends on Countries + Cities)
    results.push(
      await executeSeed('Hotels', seedHotels, {
        hotelsPerCity: options.quick ? 80 : 200,
        clearExisting: options.clearExisting,
      })
    );

    // 5. Seed Hotel Amenities (depends on hotels + amenities)
    results.push(
      await executeSeed('Hotel Amenities', seedHotelAmenities, {
        minAmenitiesPerHotel: 5,
        maxAmenitiesPerHotel: options.quick ? 15 : 25,
        clearExisting: options.clearExisting,
      })
    );

    // 6. Seed Hotel Policies (depends on hotels)
    results.push(
      await executeSeed('Hotel Policies', seedHotelPolicies, {
        clearExisting: options.clearExisting,
      })
    );

    // 7. Seed Hotel Cancellation Rules (depends on hotels)
    results.push(
      await executeSeed('Hotel Cancellation Rules', seedHotelCancellationRules, {
        clearExisting: options.clearExisting,
      })
    );

    // 8. Seed Nearby Places (depends on hotels)
    results.push(
      await executeSeed('Nearby Places', seedNearbyPlaces, {
        minPlacesPerHotel: 3,
        maxPlacesPerHotel: options.quick ? 8 : 15,
        clearExisting: options.clearExisting,
      })
    );

    // 9. Seed Rooms (depends on hotels)
    results.push(
      await executeSeed('Rooms', seedRooms, {
        roomsPerHotel: options.quick ? { min: 3, max: 5 } : { min: 3, max: 8 },
        clearExisting: options.clearExisting,
      })
    );

    // 9b. Seed Admin/Owner/Manager/Staff accounts + hotel memberships.
    // Uses the oldest hotel (or SEED_HOTEL_ID) and provisions matching Keycloak
    // accounts when Keycloak admin credentials are configured.
    results.push(
      await executeSeed('Admin & Hotel Staff', seedHotelStaff, {
        hotelId: process.env.SEED_HOTEL_ID || undefined,
        password: process.env.SEED_TEST_PASSWORD || undefined,
        syncKeycloak: !options.skipKeycloak,
      })
    );

    // 9c. Assign every remaining hotel to the shared catalog owner so payouts
    // have a primary owner for the whole bookable catalog.
    results.push(await executeSeed('Catalog Hotel Owners', seedCatalogOwners, {}));

    // 10. Seed Room Amenities (depends on rooms + amenities)
    results.push(
      await executeSeed('Room Amenities', seedRoomAmenities, {
        minAmenitiesPerRoom: 3,
        maxAmenitiesPerRoom: options.quick ? 8 : 12,
        clearExisting: options.clearExisting,
      })
    );

    // 11. Seed Room Inventory (depends on rooms)
    results.push(
      await executeSeed('Room Inventory', seedRoomInventory, {
        daysAhead: options.quick ? 30 : 90,
        clearExisting: options.clearExisting,
        priceMin: 80,
        priceMax: 350,
        currency: 'USD',
      })
    );

    // 12. Seed Bookings (depends on hotels, rooms, users)
    // results.push(
    //   await executeSeed('Bookings', seedBookings, {
    //     bookingsPerHotel: options.quick ? { min: 10, max: 20 } : { min: 20, max: 50 },
    //     clearExisting: options.clearExisting,
    //   })
    // );

    // 13. Seed Reviews (depends on hotels, users, optionally bookings)
    results.push(
      await executeSeed('Reviews', seedReviews, {
        reviewsPerHotel: options.quick ? { min: 5, max: 15 } : { min: 10, max: 30 },
        useBookings: false,
        clearExisting: options.clearExisting,
      })
    );

    // 14. Seed Images (depends on hotels, rooms - requires API server)
    if (!options.skipImages) {
      results.push(await executeSeed('Images', seedImages));
    } else {
      console.log('\n⚠️  Skipping Images as per --skip-images flag');
      results.push({ name: 'Images', success: true, duration: 0, skipped: true });
    }

    // 15. Seed Notifications (depends on users)
    results.push(
      await executeSeed('Notifications', seedNotifications, {
        notificationsPerUser: options.quick ? { min: 2, max: 5 } : { min: 3, max: 10 },
        clearExisting: options.clearExisting,
      })
    );

    // 15. Seed Permissions (standalone)
    results.push(
      await executeSeed('Permissions', seedPermissions, {
        clearExisting: options.clearExisting,
      })
    );

    // 15b. Seed demo promotions (depends on hotels, rooms and permissions)
    if (!options.skipPromotions) {
      results.push(
        await executeSeed('Promotions', seedPromotions, {
          clearExisting: options.clearExisting,
        })
      );
    } else {
      console.log('\n⚠️  Skipping demo promotions as per --skip-promotions flag');
      results.push({ name: 'Promotions', success: true, duration: 0, skipped: true });
    }

    // 16. Seed Hotel Search Snapshots (depends on hotels)
    if (!options.skipSnapshots) {
      results.push(
        await executeSeed('Hotel Search Snapshots', rebuildAllSnapshots, {
          clearExisting: options.clearExisting,
        })
      );
    } else {
      console.log('\n⚠️  Skipping Hotel Search Snapshots as per --skip-snapshots flag');
      results.push({ name: 'Hotel Search Snapshots', success: true, duration: 0, skipped: true });
    }

    // Close database connection
    await db.sequelize.close();
    console.log('\n✅ Database connection closed');

    const endTime = Date.now();
    printSummary(results, startTime, endTime);

    // Exit with appropriate code
    const hasFailures = results.some((r) => !r.success);
    process.exit(hasFailures ? 1 : 0);
  } catch (error) {
    console.error('\n❌ Fatal error during seeding:', error);
    await db.sequelize.close();
    process.exit(1);
  }
}

// If running directly
if (require.main === module) {
  seedAll();
}

module.exports = {
  seedAll,
};
