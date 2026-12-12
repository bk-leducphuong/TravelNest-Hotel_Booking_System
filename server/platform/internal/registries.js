/**
 * Registries of internal maintenance scripts runnable via the superadmin API.
 * Keys are the public task names; values are script paths relative to the
 * server root.
 */

const DATABASE_SEEDERS = {
  all: 'seeders/index.js',
  user: 'seeders/identity/user.seed.js',
  hotel_staff: 'seeders/identity/hotel_staff.seed.js',
  amenity: 'seeders/catalog/amenity.seed.js',
  hotel: 'seeders/catalog/hotel.seed.js',
  hotel_amenity: 'seeders/catalog/hotel_amenity.seed.js',
  room_inventory: 'seeders/inventory/room_inventory.seed.js',
  room_amenity: 'seeders/catalog/room_amenity.seed.js',
  permission: 'seeders/identity/permission.seed.js',
  hotel_search_snapshot: 'seeders/catalog/hotel_search_snapshot.seed.js',
  images: 'seeders/legacy/images.js',
  review: 'seeders/review/review.seed.js',
  room: 'seeders/catalog/room.seed.js',
  booking: 'seeders/booking/booking.seed.js',
  policy: 'seeders/catalog/hotel_policy.seed.js',
  cancellation_rule: 'seeders/catalog/hotel_cancellation_rule.seed.js',
  nearby_place: 'seeders/catalog/nearby_place.seed.js',
  notification: 'seeders/notification/notification.seed.js',
  city: 'seeders/catalog/city.seed.js',
  city_images: 'seeders/media/city_images.seed.js',
  country: 'seeders/catalog/country.seed.js',
  destination: 'seeders/catalog/destinations.seed.js',
};

const ANALYTICS_SEEDERS = {
  search_logs: 'seeders/analytics/search_logs.seed.js',
  hotel_views: 'seeders/analytics/hotel_view_events.seed.js',
};

module.exports = {
  DATABASE_SEEDERS,
  ANALYTICS_SEEDERS,
};
