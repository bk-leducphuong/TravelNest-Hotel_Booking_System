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
const { notifications, hotels, users, bookings } = db;

/**
 * Insert rows in bounded chunks so a single INSERT statement never exceeds
 * MySQL's `max_allowed_packet` or the server's memory budget.
 *
 * Seeding ~250k notifications as one bulkCreate produced a ~75 MB statement and
 * OOMKilled MySQL (exit 137). Chunking keeps each INSERT small and bounded.
 */
const BULK_INSERT_CHUNK_SIZE = Number(process.env.SEED_BULK_CHUNK_SIZE || 5000);

async function bulkCreateInChunks(
  model,
  rows,
  options = {},
  { chunkSize = BULK_INSERT_CHUNK_SIZE, log = console.log } = {}
) {
  if (!rows || rows.length === 0) {
    return [];
  }

  const created = [];
  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    const chunk = rows.slice(offset, offset + chunkSize);
    const result = await model.bulkCreate(chunk, options);
    if (Array.isArray(result)) {
      created.push(...result);
    }
    log(
      `   💾 Inserted ${Math.min(offset + chunkSize, rows.length)}/${rows.length} notification(s)`
    );
  }

  return created;
}

// Legacy notification type aliases (used for seeding convenience)
// These are mapped to the new ENUM-based notification_type/category/priority below.
const NOTIFICATION_TYPES = [
  'booking',
  'review',
  'cancellation',
  'payment',
  'reminder',
  'update',
  'system',
  'promotion',
];

// Notification message templates by type
const NOTIFICATION_MESSAGES = {
  booking: [
    'New booking received: {customerName} booked {rooms} room(s) from {checkIn} to {checkOut}',
    'Booking confirmation: {customerName} has made a reservation for {guests} guests',
    'New reservation: {customerName} booked {rooms} room(s) for {nights} nights',
    'Booking alert: {customerName} has confirmed a booking from {checkIn} to {checkOut}',
  ],
  review: [
    'New review received: {customerName} left a {rating}-star review',
    'Review notification: {customerName} has reviewed your hotel',
    'New feedback: {customerName} posted a review with {rating} stars',
    'Review update: {customerName} shared their experience',
  ],
  cancellation: [
    'Booking cancelled: {customerName} cancelled their reservation',
    'Cancellation notice: {customerName} has cancelled booking {bookingCode}',
    'Reservation cancelled: {customerName} cancelled their booking',
  ],
  payment: [
    'Payment received: {customerName} has completed payment for booking {bookingCode}',
    'Payment confirmation: Payment received from {customerName}',
    'Payment notification: {customerName} paid for their reservation',
  ],
  reminder: [
    'Reminder: Check-in reminder for {customerName} arriving on {checkIn}',
    'Upcoming booking: {customerName} will check in on {checkIn}',
    'Check-in reminder: {customerName} is arriving tomorrow',
  ],
  update: [
    'Booking updated: {customerName} modified their reservation',
    'Reservation change: {customerName} updated their booking details',
    "Update notification: Changes made to {customerName}'s booking",
  ],
  system: [
    'System maintenance scheduled for tonight',
    'System update: New features available',
    'Maintenance notice: Scheduled downtime this weekend',
  ],
  promotion: [
    'New promotion: Special discount available this month',
    'Promotional offer: Limited time discount for bookings',
    'Special deal: 20% off for new bookings',
  ],
};

// Map legacy seed types to the new notifications table schema
const LEGACY_TYPE_CONFIG = {
  booking: {
    type: 'booking_new',
    category: 'booking',
    priority: 'high',
    title: 'New booking received',
  },
  review: {
    type: 'review_new',
    category: 'review',
    priority: 'normal',
    title: 'New review received',
  },
  cancellation: {
    type: 'booking_cancelled',
    category: 'booking',
    priority: 'normal',
    title: 'Booking cancelled',
  },
  payment: {
    type: 'payment_success',
    category: 'payment',
    priority: 'high',
    title: 'Payment received',
  },
  reminder: {
    type: 'system_alert',
    category: 'system',
    priority: 'normal',
    title: 'Booking reminder',
  },
  update: {
    type: 'booking_status_update',
    category: 'booking',
    priority: 'normal',
    title: 'Booking updated',
  },
  system: {
    type: 'system_alert',
    category: 'system',
    priority: 'normal',
    title: 'System alert',
  },
  promotion: {
    type: 'promotion',
    category: 'marketing',
    priority: 'low',
    title: 'New promotion',
  },
};

const DEFAULT_NOTIFICATION_CONFIG = {
  type: 'system_alert',
  category: 'system',
  priority: 'normal',
  title: 'System notification',
};

/**
 * Generate a notification message based on type
 * @param {string} type - Notification type
 * @param {Object} data - Data for message template
 * @returns {string} Notification message
 */
function generateNotificationMessage(type, data = {}) {
  const templates = NOTIFICATION_MESSAGES[type] || NOTIFICATION_MESSAGES.system;
  let message = faker.helpers.arrayElement(templates);

  // Replace placeholders
  const placeholders = {
    customerName: data.customerName || faker.person.fullName(),
    rooms: data.rooms || faker.number.int({ min: 1, max: 3 }),
    checkIn: data.checkIn || faker.date.future().toLocaleDateString(),
    checkOut: data.checkOut || faker.date.future().toLocaleDateString(),
    guests: data.guests || faker.number.int({ min: 1, max: 6 }),
    nights: data.nights || faker.number.int({ min: 1, max: 14 }),
    rating: data.rating || faker.number.int({ min: 1, max: 5 }),
    bookingCode: data.bookingCode || `BK${faker.string.alphanumeric(8).toUpperCase()}`,
  };

  Object.keys(placeholders).forEach((key) => {
    message = message.replace(`{${key}}`, placeholders[key]);
  });

  return message;
}

/**
 * Generate fake notification data
 * @param {string|null} senderId - Sender (user) ID (nullable for system)
 * @param {string} receiverId - Receiver (user) ID
 * @param {Object} options - Options
 * @returns {Object} Notification data object
 */
function generateNotification(senderId, receiverId, options = {}) {
  const legacyType = options.type || faker.helpers.arrayElement(NOTIFICATION_TYPES);

  // Get customer name if sender is a user
  let customerName = null;
  if (senderId) {
    customerName = faker.person.fullName();
  }

  const typeConfig = LEGACY_TYPE_CONFIG[legacyType] || DEFAULT_NOTIFICATION_CONFIG;

  // Generate message based on type
  const message = generateNotificationMessage(legacyType, {
    customerName,
    ...options.data,
  });

  // Determine if notification is read (older notifications more likely to be read)
  const isRead =
    options.isRead !== undefined ? options.isRead : faker.datatype.boolean({ probability: 0.3 }); // 30% chance of being read

  const notification = {
    receiver_id: receiverId,
    sender_id: senderId || null,
    notification_type: typeConfig.type,
    category: typeConfig.category,
    priority: typeConfig.priority,
    title: options.title || typeConfig.title,
    message,
    is_read: isRead,
    created_at: faker.date.past({ years: 1 }),
  };

  return notification;
}

/**
 * Seed notifications into the database
 * @param {Object} options - Seeding options
 * @param {number|Object} options.notificationsPerHotel - Number of notifications per hotel (default: random 10-30)
 *   Can be a number or object with min/max: { min: 10, max: 30 }
 * @param {boolean} options.clearExisting - Whether to clear existing notifications (default: false)
 * @param {Array<number>} options.hotelIds - Specific hotel IDs to seed (optional, seeds all if not provided)
 * @param {boolean} options.useBookings - Whether to use existing bookings for notification data (default: false)
 */
async function seedNotifications(options = {}) {
  const {
    notificationsPerHotel = { min: 10, max: 30 },
    clearExisting = false,
    hotelIds = null,
    useBookings = false,
  } = options;

  try {
    await loadFaker();
    console.log('🌱 Starting notification seeding...');

    // Get all hotels or specific hotels
    let hotelQuery = {};
    if (hotelIds && Array.isArray(hotelIds) && hotelIds.length > 0) {
      hotelQuery = { id: hotelIds };
    }

    const existingHotels = await hotels.findAll({
      where: hotelQuery,
      attributes: ['id'],
    });

    if (existingHotels.length === 0) {
      console.log('❌ No hotels found in database. Please seed hotels first.');
      return;
    }

    // Get all users (can be customers, partners, or admins as senders)
    const existingUsers = await users.findAll({
      attributes: ['id', 'full_name'],
    });

    if (existingUsers.length === 0) {
      console.log('❌ No users found in database. Please seed users first.');
      return;
    }

    // Get bookings if useBookings is true
    let existingBookings = [];
    if (useBookings) {
      existingBookings = await bookings.findAll({
        attributes: [
          'booking_id',
          'booking_code',
          'buyer_id',
          'hotel_id',
          'check_in_date',
          'check_out_date',
          'number_of_guests',
          'quantity',
        ],
      });
      console.log(`📋 Found ${existingBookings.length} booking(s)`);
    }

    console.log(`🏨 Found ${existingHotels.length} hotel(s)`);
    console.log(`👥 Found ${existingUsers.length} user(s)`);

    // Clear existing notifications if requested
    if (clearExisting) {
      console.log('🗑️  Clearing existing notifications...');
      if (hotelIds && Array.isArray(hotelIds) && hotelIds.length > 0) {
        // In the new schema, receiver_id references users.
        await notifications.destroy({ where: { receiver_id: hotelIds } });
      } else {
        await notifications.destroy({ where: {}, truncate: true });
      }
      console.log('✅ Existing notifications cleared');
    }

    let totalNotificationsCreated = 0;
    const notificationsToCreate = [];

    // Generate notifications for each hotel
    for (const hotel of existingHotels) {
      const hotelId = hotel.id || hotel.get?.('id');

      // Get bookings for this hotel if using bookings
      const hotelBookings = useBookings
        ? existingBookings.filter((b) => (b.hotel_id || b.get?.('hotel_id')) === hotelId)
        : [];

      // Determine number of notifications for this hotel
      let numNotifications;
      if (typeof notificationsPerHotel === 'number') {
        numNotifications = notificationsPerHotel;
      } else {
        numNotifications = faker.number.int({
          min: notificationsPerHotel.min || 10,
          max: notificationsPerHotel.max || 30,
        });
      }

      // Generate notifications
      for (let i = 0; i < numNotifications; i++) {
        // Select a random user as sender (or system sender with ID 0)
        const useSystemSender = faker.datatype.boolean({ probability: 0.1 }); // 10% system notifications
        let senderId = null;

        if (!useSystemSender) {
          const randomUser =
            existingUsers[faker.number.int({ min: 0, max: existingUsers.length - 1 })];
          senderId = randomUser.id || randomUser.get?.('id');
        }

        // Select a random user as receiver (who actually gets the notification)
        const randomReceiver =
          existingUsers[faker.number.int({ min: 0, max: existingUsers.length - 1 })];
        const receiverId = randomReceiver.id || randomReceiver.get?.('id');

        // Determine notification type
        const notificationType = faker.helpers.arrayElement(NOTIFICATION_TYPES);
        let notificationData = {};

        // If using bookings and type is booking-related, use real booking data
        if (
          useBookings &&
          hotelBookings.length > 0 &&
          ['booking', 'cancellation', 'payment', 'reminder', 'update'].includes(notificationType) &&
          faker.datatype.boolean()
        ) {
          const randomBooking =
            hotelBookings[faker.number.int({ min: 0, max: hotelBookings.length - 1 })];
          const bookingCode = randomBooking.booking_code || randomBooking.get?.('booking_code');
          const buyerId = randomBooking.buyer_id || randomBooking.get?.('buyer_id');
          const checkIn = randomBooking.check_in_date || randomBooking.get?.('check_in_date');
          const checkOut = randomBooking.check_out_date || randomBooking.get?.('check_out_date');
          const guests = randomBooking.number_of_guests || randomBooking.get?.('number_of_guests');
          const rooms = randomBooking.quantity || randomBooking.get?.('quantity');

          // Get customer name
          const buyer = await users.findByPk(buyerId, {
            attributes: ['full_name'],
          });
          const customerName = buyer?.full_name || faker.person.fullName();

          notificationData = {
            customerName,
            bookingCode,
            checkIn: new Date(checkIn).toLocaleDateString(),
            checkOut: new Date(checkOut).toLocaleDateString(),
            guests,
            rooms,
            nights: Math.ceil((new Date(checkOut) - new Date(checkIn)) / (1000 * 60 * 60 * 24)),
          };

          // Override sender to booking buyer for booking-related notifications
          if (notificationType === 'booking' && buyerId) {
            senderId = buyerId;
          }
        }

        const notification = generateNotification(senderId, receiverId, {
          type: notificationType,
          data: notificationData,
        });

        notificationsToCreate.push(notification);
      }

      console.log(`   🔔 Generated ${numNotifications} notification(s) for hotel ID ${hotelId}`);
    }

    // Bulk create all notifications in bounded chunks (see bulkCreateInChunks):
    // a single ~250k-row INSERT exceeds max_allowed_packet and has OOMKilled MySQL.
    if (notificationsToCreate.length > 0) {
      console.log(`\n💾 Creating ${notificationsToCreate.length} notification(s) in database...`);
      await bulkCreateInChunks(notifications, notificationsToCreate, {
        validate: true,
        ignoreDuplicates: true,
      });
      totalNotificationsCreated = notificationsToCreate.length;
      console.log(`✅ ${totalNotificationsCreated} notification(s) created successfully`);
    }

    // Display summary
    const totalNotifications = await notifications.count();
    const notificationsByReceiver = await notifications.findAll({
      attributes: [
        'receiver_id',
        [sequelize.fn('COUNT', sequelize.col('id')), 'notification_count'],
      ],
      group: ['receiver_id'],
      raw: true,
    });

    const notificationsByType = await notifications.findAll({
      attributes: ['notification_type', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
      group: ['notification_type'],
      raw: true,
    });

    const readCount = await notifications.count({ where: { is_read: true } });
    const unreadCount = await notifications.count({ where: { is_read: false } });

    console.log('\n📊 Notification Summary:');
    console.log(`   Total notifications: ${totalNotifications}`);
    console.log(`   Notifications created in this run: ${totalNotificationsCreated}`);
    console.log(`   Read: ${readCount}`);
    console.log(`   Unread: ${unreadCount}`);

    if (notificationsByType.length > 0) {
      console.log('\n   Notifications by type:');
      notificationsByType.forEach((item) => {
        console.log(`     ${item.notification_type || 'null'}: ${item.count}`);
      });
    }

    if (notificationsByReceiver.length > 0 && notificationsByReceiver.length <= 10) {
      console.log('\n   Notifications per receiver:');
      notificationsByReceiver.forEach((item) => {
        console.log(
          `     Receiver ${item.receiver_id}: ${item.notification_count} notification(s)`
        );
      });
    }
  } catch (error) {
    console.error('❌ Error seeding notifications:', error);
    throw error;
  }
}

/**
 * Seed notifications for a specific hotel
 * @param {number} hotelId - Hotel ID
 * @param {number} count - Number of notifications to generate
 * @param {boolean} useBookings - Whether to use existing bookings
 * @returns {Promise<Array>} Created notifications
 */
async function seedNotificationsForHotel(hotelId, count = 20, useBookings = false) {
  try {
    await loadFaker();
    // Verify hotel exists
    const hotel = await hotels.findByPk(hotelId);
    if (!hotel) {
      throw new Error(`Hotel with ID ${hotelId} not found`);
    }

    // Get users
    const existingUsers = await users.findAll({
      attributes: ['id', 'full_name'],
    });

    if (existingUsers.length === 0) {
      throw new Error('No users found in database');
    }

    // Get bookings if useBookings is true
    let hotelBookings = [];
    if (useBookings) {
      hotelBookings = await bookings.findAll({
        where: { hotel_id: hotelId },
        attributes: [
          'booking_id',
          'booking_code',
          'buyer_id',
          'check_in_date',
          'check_out_date',
          'number_of_guests',
          'quantity',
        ],
      });
    }

    const notificationsToCreate = [];

    for (let i = 0; i < count; i++) {
      const useSystemSender = faker.datatype.boolean({ probability: 0.1 });
      let senderId = null;

      if (!useSystemSender) {
        const randomUser =
          existingUsers[faker.number.int({ min: 0, max: existingUsers.length - 1 })];
        senderId = randomUser.id || randomUser.get?.('id');
      }

      // Select a random user as receiver
      const randomReceiver =
        existingUsers[faker.number.int({ min: 0, max: existingUsers.length - 1 })];
      const receiverId = randomReceiver.id || randomReceiver.get?.('id');

      const notificationType = faker.helpers.arrayElement(NOTIFICATION_TYPES);
      let notificationData = {};

      if (
        useBookings &&
        hotelBookings.length > 0 &&
        ['booking', 'cancellation', 'payment', 'reminder', 'update'].includes(notificationType) &&
        faker.datatype.boolean()
      ) {
        const randomBooking =
          hotelBookings[faker.number.int({ min: 0, max: hotelBookings.length - 1 })];
        const bookingCode = randomBooking.booking_code || randomBooking.get?.('booking_code');
        const buyerId = randomBooking.buyer_id || randomBooking.get?.('buyer_id');
        const checkIn = randomBooking.check_in_date || randomBooking.get?.('check_in_date');
        const checkOut = randomBooking.check_out_date || randomBooking.get?.('check_out_date');
        const guests = randomBooking.number_of_guests || randomBooking.get?.('number_of_guests');
        const rooms = randomBooking.quantity || randomBooking.get?.('quantity');

        const buyer = await users.findByPk(buyerId, {
          attributes: ['full_name'],
        });
        const customerName = buyer?.full_name || faker.person.fullName();

        notificationData = {
          customerName,
          bookingCode,
          checkIn: new Date(checkIn).toLocaleDateString(),
          checkOut: new Date(checkOut).toLocaleDateString(),
          guests,
          rooms,
          nights: Math.ceil((new Date(checkOut) - new Date(checkIn)) / (1000 * 60 * 60 * 24)),
        };

        if (notificationType === 'booking' && buyerId) {
          senderId = buyerId;
        }
      }

      const notification = generateNotification(senderId, receiverId, {
        type: notificationType,
        data: notificationData,
      });

      notificationsToCreate.push(notification);
    }

    const createdNotifications = await bulkCreateInChunks(
      notifications,
      notificationsToCreate,
      { validate: true },
      { log: () => {} }
    );

    console.log(`✅ Created ${createdNotifications.length} notification(s) for hotel ${hotelId}`);
    return createdNotifications;
  } catch (error) {
    console.error(`❌ Error seeding notifications for hotel ${hotelId}:`, error);
    throw error;
  }
}

/**
 * Generate notification data without saving to database (for testing)
 * @param {number} senderId - Sender ID
 * @param {number} receiverId - Receiver (hotel) ID
 * @param {Object} options - Options
 * @returns {Object} Notification data object
 */
function generateNotificationData(senderId, receiverId, options = {}) {
  return generateNotification(senderId, receiverId, options);
}

// If running directly
if (require.main === module) {
  (async () => {
    try {
      // Test database connection
      await sequelize.authenticate();
      console.log('✅ Database connection established');

      // Seed notifications
      await seedNotifications({
        notificationsPerHotel: { min: 10, max: 30 }, // Random 10-30 notifications per hotel
        useBookings: false, // Set to true to use existing bookings for notification data
        clearExisting: false, // Set to true to clear existing notifications
        // hotelIds: [1, 2, 3], // Optional: seed only specific hotels
      });

      // Close database connection
      await sequelize.close();
      console.log('✅ Database connection closed');
      process.exit(0);
    } catch (error) {
      console.error('❌ Seeding failed:', error);
      process.exit(1);
    }
  })();
}

module.exports = {
  seedNotifications,
  seedNotificationsForHotel,
  generateNotificationData,
  generateNotification,
};
