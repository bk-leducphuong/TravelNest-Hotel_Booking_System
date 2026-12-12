jest.mock('@platform/database/connection', () => {
  const { Sequelize } = require('sequelize');
  return new Sequelize('travelnest_test', 'test', 'test', {
    dialect: 'mysql',
    logging: false,
  });
});

const db = require('@platform/database');

const MODULE_TABLES = {
  analytics: ['analytics_hotel_view_events', 'analytics_search_logs'],
  booking: ['bookings', 'booking_rooms', 'holds', 'hold_rooms'],
  catalog: [
    'amenities',
    'cities',
    'countries',
    'destinations',
    'hotels',
    'hotel_amenities',
    'hotel_cancellation_rules',
    'hotel_policies',
    'hotel_search_snapshots',
    'images',
    'image_variants',
    'nearby_places',
    'rooms',
    'room_amenities',
  ],
  identity: [
    'auth_accounts',
    'hotel_users',
    'permissions',
    'roles',
    'role_permissions',
    'saved_hotels',
    'users',
    'user_roles',
    'viewed_hotels',
  ],
  inventory: ['room_inventory'],
  messaging: ['conversations', 'conversation_reads', 'messages', 'message_attachments'],
  notification: [
    'notifications',
    'notification_deliveries',
    'notification_event_receipts',
    'notification_inbound_events',
    'notification_preferences',
  ],
  payment: [
    'connected_payment_accounts',
    'idempotency_keys',
    'invoices',
    'ledger_accounts',
    'ledger_entries',
    'payments',
    'payment_outbox',
    'refunds',
    'saved_payment_methods',
    'transactions',
    'webhook_event_logs',
  ],
  payout: ['payouts', 'payout_items'],
  promotion: ['promotions', 'promotion_redemptions', 'promotion_rooms', 'promotion_user_usage'],
  review: [
    'hotel_rating_summaries',
    'reviews',
    'review_helpful_votes',
    'review_media',
    'review_replies',
  ],
  superadmin: ['platform_finance_totals', 'platform_status_counts'],
};

afterAll(async () => {
  await db.sequelize.close();
});

describe('database model discovery', () => {
  it.each(Object.entries(MODULE_TABLES))(
    'registers all %s models from their new folders',
    (_module, tables) => {
      for (const table of tables) {
        const alias = table
          .split('_')
          .map((part) => part[0].toUpperCase() + part.slice(1))
          .join('');
        expect(db[table]).toBeDefined();
        expect(db[table].sequelize).toBe(db.sequelize);
        expect(db[alias]).toBe(db[table]);
      }
    }
  );

  it('registers catalog tables and preserves aliases and cross-module associations', () => {
    const tables = [
      'amenities',
      'cities',
      'countries',
      'destinations',
      'hotels',
      'hotel_amenities',
      'hotel_cancellation_rules',
      'hotel_policies',
      'hotel_search_snapshots',
      'images',
      'image_variants',
      'nearby_places',
      'rooms',
      'room_amenities',
    ];

    for (const table of tables) {
      expect(db[table]).toBeDefined();
      expect(db[table].sequelize).toBe(db.sequelize);
    }

    expect(db.Hotels).toBe(db.hotels);
    expect(db.HotelSearchSnapshots).toBe(db.hotel_search_snapshots);
    expect(db.hotels.associations.rooms.target).toBe(db.rooms);
    expect(db.hotels.associations.reviews.target).toBe(db.reviews);
    expect(db.rooms.associations.hotel.target).toBe(db.hotels);
  });
});
