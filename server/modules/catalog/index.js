const mediaModule = require('@modules/media');
const roomRepository = require('./infrastructure/room-admin.repository');
const guestRoutes = require('./api/guest.routes');
const adminRoutes = require('./api/admin.routes');
const locationAdminRoutes = require('./api/location.routes');
const amenityAdminRoutes = require('./api/amenity.routes');
const hotelRepository = require('./infrastructure/hotel.repository');
const destinationRepository = require('./infrastructure/destination.repository');
const hotelSnapshot = require('./infrastructure/hotel_search_snapshot.repository');
const { getHotelDetails } = require('./application/guest/getHotelDetails');
const { searchRooms } = require('./application/guest/searchRooms');
const { getHotelPolicies } = require('./application/guest/getHotelPolicies');
const { getNearbyPlaces } = require('./application/guest/getNearbyPlaces');
const { getNearbyPlacesByCategory } = require('./application/guest/getNearbyPlacesByCategory');
const { getHotelsByIds } = require('./application/guest/getHotelsByIds');
const { getRecentlyViewedHotels } = require('./application/guest/getRecentlyViewedHotels');
const { getTrendingHotels } = require('./application/guest/getTrendingHotels');
const { recordRecentlyViewedHotel } = require('./application/guest/recordRecentlyViewedHotel');

/**
 * Catalog module - public interface.
 *
 * Owns hotels and rooms: hotel details/search, nearby places, policies, hotel
 * cards, and room lookup. Other modules may only use what is exported here;
 * never Catalog's models or repositories directly.
 */

async function getRoomsForHotel(hotelId) {
  return await roomRepository.findByHotelId(hotelId);
}

async function getRoomById(roomId) {
  return await roomRepository.findById(roomId);
}

async function getRoomForHotel(roomId, hotelId) {
  return await roomRepository.findByIdAndHotelId(roomId, hotelId);
}

// Write API for partner onboarding (catalog owns hotels + rooms).
async function createHotel(hotelData, options = {}) {
  return await hotelRepository.createHotel(hotelData, options);
}

async function updateHotel(hotelId, hotelData, options = {}) {
  return await hotelRepository.updateHotelFromPayload(hotelId, hotelData, options);
}

async function findCityIdByName(name, options = {}) {
  return await hotelRepository.findCityIdByName(name, options);
}

async function createRoom(roomData, options = {}) {
  return await roomRepository.create(roomData, options);
}

async function updateRoom(roomId, values, options = {}) {
  return await roomRepository.update(roomId, values, options);
}

async function findRoomByHotelAndName(hotelId, roomName, options = {}) {
  return await roomRepository.findByHotelAndName(hotelId, roomName, options);
}

// Destination resolution (MySQL-only: cached active list + in-memory matching).
async function getActiveDestinationById(destinationId) {
  return await destinationRepository.findActiveById(destinationId);
}

async function findBestMatchDestinationByName(text) {
  return await destinationRepository.findBestMatchByName(text);
}

async function suggestDestinations(text, limit) {
  return await destinationRepository.suggest(text, limit);
}

/**
 * Drop the in-process destination cache. Call after a destination is created,
 * edited or deactivated so the change is visible immediately.
 */
function invalidateDestinationsCache() {
  destinationRepository.invalidateCache();
}

// City images (used by search to enrich destination cards). Media owns the
// image tables/repository.
async function getCityImagesByCityIds(cityIds, options = {}) {
  return await mediaModule.getCityImagesByCityIds(cityIds, options);
}

// Active hotel counts for destination cards ("N hotels").
async function getActiveHotelCountsByDestination(filters = {}) {
  return await hotelRepository.countActiveHotelsByDestination(filters);
}

module.exports = {
  guestRoutes,
  adminRoutes,
  locationAdminRoutes,
  amenityAdminRoutes,

  // rooms
  getRoomsForHotel,
  getRoomById,
  getRoomForHotel,

  // onboarding writes
  createHotel,
  updateHotel,
  findCityIdByName,
  createRoom,
  updateRoom,
  findRoomByHotelAndName,

  // destinations
  getActiveDestinationById,
  findBestMatchDestinationByName,
  suggestDestinations,
  invalidateDestinationsCache,
  getCityImagesByCityIds,
  getActiveHotelCountsByDestination,

  // hotel search-snapshot projection (used by the snapshot worker + seeders)
  hotelSnapshot,

  // hotels
  getHotelDetails,
  searchRooms,
  getHotelPolicies,
  getNearbyPlaces,
  getNearbyPlacesByCategory,
  getHotelsByIds,
  getRecentlyViewedHotels,
  getTrendingHotels,
  recordRecentlyViewedHotel,
};
