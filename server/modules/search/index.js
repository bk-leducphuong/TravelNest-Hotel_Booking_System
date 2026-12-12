const { searchHotels } = require('./services/searchHotels');
const { getHotelAvailability } = require('./services/getHotelAvailability');
const { getHotelDeals } = require('./services/getHotelDeals');
const { recordRecentSearch, getRecentSearches } = require('./services/recentSearches');
const { getTrendingDestinations } = require('./services/getTrendingDestinations');
const {
  getAutocompleteSuggestions,
  getDestinationAutocomplete,
} = require('./services/autocomplete');
const { saveSearchLog } = require('./services/saveSearchLog');
const { getIpLocation } = require('./services/ipLocation');
const guestRoutes = require('./guest.routes');

/**
 * Search module - public interface.
 *
 * Owns hotel search (MySQL-only), availability, autocomplete, trending
 * destinations and recent-search history. Other code must go through here,
 * never the application internals.
 *
 * Candidate extraction to a dedicated search service is a documented target;
 * this module is the seam that makes that move mechanical.
 */
module.exports = {
  guestRoutes,
  searchHotels,
  getHotelAvailability,
  getHotelDeals,
  recordRecentSearch,
  getRecentSearches,
  getTrendingDestinations,
  getAutocompleteSuggestions,
  getDestinationAutocomplete,
  saveSearchLog,
  getIpLocation,
};
