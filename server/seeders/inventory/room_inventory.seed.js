require('dotenv').config({
  path: `.env.${process.env.NODE_ENV}`,
});

let faker;
async function loadFaker() {
  if (!faker) {
    const mod = await import('@faker-js/faker');
    faker = mod.faker ?? mod.default ?? mod;
  }
}

const db = require('../../platform/database/index');
const sequelize = require('../../platform/database/connection');
const { CURRENCIES } = require('../../shared/payment');

const { rooms: Rooms, room_inventory: RoomInventory } = db;

/**
 * Format date as YYYY-MM-DD for DATEONLY
 * @param {Date} d
 * @returns {string}
 */
function toDateOnly(d) {
  return d.toISOString().slice(0, 10);
}

/**
 * Generate inventory records for one room over a date range
 * @param {string} roomId - Room UUID
 * @param {number} quantity - Room quantity (total_rooms per date)
 * @param {Date} startDate - First date (inclusive)
 * @param {Date} endDate - Last date (inclusive)
 * @param {Object} options - priceMin, priceMax, currency
 * @returns {Array<Object>}
 */
function generateInventoryForRoom(roomId, quantity, startDate, endDate, options = {}) {
  const { priceMin = 80, priceMax = 350, currency = 'USD' } = options;

  const records = [];
  const current = new Date(startDate);
  current.setHours(0, 0, 0, 0);
  const end = new Date(endDate);
  end.setHours(0, 0, 0, 0);

  while (current <= end) {
    const dateStr = toDateOnly(current);
    records.push({
      room_id: roomId,
      date: dateStr,
      total_rooms: quantity,
      booked_rooms: 0,
      held_rooms: 0,
      status: 'open',
      price_per_night: String(
        faker.number.float({ min: priceMin, max: priceMax, fractionDigits: 2 })
      ),
      currency,
    });

    current.setDate(current.getDate() + 1);
  }

  return records;
}

/**
 * Seed room_inventory for a date range
 * @param {Object} options - Seeding options
 * @param {number} options.daysAhead - Days from today to seed (default: 90)
 * @param {Array<string>} options.roomIds - Room UUIDs to seed (default: all)
 * @param {boolean} options.clearExisting - Clear existing inventory first (default: false)
 * @param {number} options.priceMin - Min price per night (default: 80)
 * @param {number} options.priceMax - Max price per night (default: 350)
 * @param {string} options.currency - Currency code (default: 'USD')
 * @param {number} options.batchSize - Number of inventory rows to insert per batch (default: 10000)
 * @returns {Promise<{ created: number }>}
 */
async function seedRoomInventory(options = {}) {
  const {
    daysAhead = 90,
    roomIds = null,
    clearExisting = false,
    priceMin = 80,
    priceMax = 350,
    currency = 'USD',
    batchSize = 10000,
  } = options;

  if (!CURRENCIES.includes(currency)) {
    throw new Error(`Invalid currency: ${currency}. Must be one of: ${CURRENCIES.join(', ')}`);
  }

  try {
    await loadFaker();
    console.log('🌱 Starting room inventory seeding...');

    const where = roomIds && roomIds.length > 0 ? { id: roomIds } : {};
    const roomList = await Rooms.findAll({
      where,
      attributes: ['id', 'quantity'],
    });

    if (roomList.length === 0) {
      console.log('⚠️  No rooms found. Seed rooms first.');
      return { created: 0 };
    }

    if (clearExisting) {
      const ids = roomList.map((r) => r.id);
      console.log('🗑️  Clearing existing room_inventory for selected rooms...');
      const deleted = await RoomInventory.destroy({ where: { room_id: ids } });
      console.log(`✅ Deleted ${deleted} existing row(s)`);
    }

    const startDate = new Date();
    startDate.setHours(0, 0, 0, 0);
    const endDate = new Date(startDate);
    endDate.setDate(endDate.getDate() + daysAhead - 1);

    const opts = { priceMin, priceMax, currency };
    let created = 0;
    let pendingRecords = [];

    for (const room of roomList) {
      const quantity = Math.max(1, Number(room.quantity) || 1);
      const records = generateInventoryForRoom(room.id, quantity, startDate, endDate, opts);
      pendingRecords.push(...records);

      if (pendingRecords.length >= batchSize) {
        await RoomInventory.bulkCreate(pendingRecords, {
          validate: true,
        });
        created += pendingRecords.length;
        pendingRecords = [];
        console.log(`📊 Created ${created} room_inventory row(s)`);
      }
    }

    if (pendingRecords.length > 0) {
      await RoomInventory.bulkCreate(pendingRecords, {
        validate: true,
      });
      created += pendingRecords.length;
      console.log(`📊 Created ${created} room_inventory row(s)`);
    }

    const total = await RoomInventory.count();
    console.log(`🎉 Total room_inventory rows: ${total}`);

    return { created };
  } catch (error) {
    console.error('❌ Error seeding room inventory:', error);
    throw error;
  }
}

if (require.main === module) {
  (async () => {
    try {
      await sequelize.authenticate();
      console.log('✅ Database connection established');

      await seedRoomInventory({
        daysAhead: 90,
        clearExisting: false,
        priceMin: 80,
        priceMax: 350,
        currency: 'USD',
      });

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
  seedRoomInventory,
  generateInventoryForRoom,
  toDateOnly,
};
