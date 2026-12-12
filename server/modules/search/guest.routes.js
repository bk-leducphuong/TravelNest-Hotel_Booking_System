const express = require('express');
const { authenticate, optionalAuthenticate } = require('@platform/auth/auth.middleware');
const validate = require('@platform/http/validate.middleware');
const searchSchema = require('./guest.schema');
const {
  searchHotels,
  searchMapHotels,
  getIpLocation,
  getHotelAvailability,
  getHotelDeals,
  getAutocompleteSuggestions,
  getDestinationAutocomplete,
  saveSearchInformation,
  getRecentSearches,
  getTrendingDestinations,
} = require('./search.controller');
const router = express.Router();

router.get(
  '/hotels/map',
  optionalAuthenticate,
  validate(searchSchema.searchMapHotels),
  searchMapHotels
);

router.get('/geo/ip', getIpLocation);

// Mounted at /api/v1/search in routes/index.js. Middleware runs left to
// right: attach optional identity, validate/sanitize query, then call the
// controller. Searching is public; identity adds favorites and recent history.
router.get('/hotels', optionalAuthenticate, validate(searchSchema.searchHotels), searchHotels);

router.get('/deals', optionalAuthenticate, validate(searchSchema.getHotelDeals), getHotelDeals);

router.get(
  '/hotels/:hotelId/availability',
  validate(searchSchema.getHotelAvailability),
  getHotelAvailability
);

router.get(
  '/autocomplete',
  validate(searchSchema.getAutocompleteSuggestions),
  getAutocompleteSuggestions
);

router.get(
  '/destinations/autocomplete',
  validate(searchSchema.getDestinationAutocomplete),
  getDestinationAutocomplete
);

router.post(
  '/log',
  optionalAuthenticate,
  validate(searchSchema.saveSearchInformation),
  saveSearchInformation
);

router.get('/recent', authenticate, validate(searchSchema.getRecentSearches), getRecentSearches);

router.get(
  '/destinations/trending',
  validate(searchSchema.getTrendingDestinations),
  getTrendingDestinations
);

module.exports = router;
