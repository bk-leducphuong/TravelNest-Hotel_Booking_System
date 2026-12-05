const searchUseCases = {
  searchHotels: require('../application/searchHotels').searchHotels,
  getHotelAvailability: require('../application/getHotelAvailability').getHotelAvailability,
  getHotelDeals: require('../application/getHotelDeals').getHotelDeals,
  getRecentSearches: require('../application/recentSearches').getRecentSearches,
  recordRecentSearch: require('../application/recentSearches').recordRecentSearch,
  getTrendingDestinations: require('../application/getTrendingDestinations')
    .getTrendingDestinations,
  getAutocompleteSuggestions: require('../application/autocomplete').getAutocompleteSuggestions,
  getDestinationAutocomplete: require('../application/autocomplete').getDestinationAutocomplete,
  saveSearchLog: require('../application/saveSearchLog').saveSearchLog,
  getIpLocation: require('../application/ipLocation').getIpLocation,
};
const logger = require('@config/logger.config');
const { getAuthenticatedUserId } = require('@helpers/auth-context.helper');

/** Preserve omitted numeric filters as undefined; zero is a supplied value. */
function parseNumber(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Normalize counts/page values for downstream application functions. */
function parseInteger(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = parseInt(value, 10);
  return Number.isInteger(parsed) ? parsed : undefined;
}

/** Accept repeated query values or comma-separated lists and normalize items. */
function parseList(value, mapper = (item) => item) {
  if (value === undefined || value === null || value === '') return undefined;
  const rawValues = Array.isArray(value) ? value : String(value).split(',');
  const values = rawValues
    .map((item) => mapper(String(item).trim()))
    .filter((item) => item !== '' && item !== null && item !== undefined);

  return values.length > 0 ? values : undefined;
}

/** Distinguish explicit false from an omitted flag (undefined). */
function parseBoolean(value) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return undefined;
}

/**
 * GET /api/v1/search/hotels
 * HTTP adapter for MySQL search. Route validation has already sanitized the
 * query; this handler translates it into application parameters, resolves the
 * optional user, and returns the response envelope built by the application.
 * SQL, availability checks and ranking belong to the application/repository.
 *
 * Errors propagate to Express error handling. History and analytics are
 * best-effort side effects and are not awaited before sending the response.
 *
 * Query params:
 * - Location: city, country, latitude, longitude, radius
 * - Dates: checkIn, checkOut (ISO format, required)
 * - Guests: adults (required), children, rooms
 * - Filters: minPrice, maxPrice, minRating, hotelClass, amenities, freeCancellation, payAtProperty
 * - Sorting: sortBy (relevance, price_asc, price_desc, rating, distance, popularity)
 * - Pagination: page, limit
 */
const searchHotels = async (req, res) => {
  const searchParams = {
    // Location
    city: req.query.city,
    country: req.query.country,
    destinationId: req.query.destinationId,
    latitude: parseNumber(req.query.latitude),
    longitude: parseNumber(req.query.longitude),
    radius: parseNumber(req.query.radius),

    // Dates (required)
    checkIn: req.query.checkIn || req.query.checkInDate,
    checkOut: req.query.checkOut || req.query.checkOutDate,

    // Guests (required)
    adults: parseInteger(req.query.adults),
    children: parseInteger(req.query.children),
    rooms: parseInteger(req.query.rooms),

    // Filters
    minPrice: parseNumber(req.query.minPrice),
    maxPrice: parseNumber(req.query.maxPrice),
    minRating: parseNumber(req.query.minRating),
    hotelClass: parseList(req.query.hotelClass, (item) => parseInteger(item)),
    amenities: parseList(req.query.amenities, (item) => item.toUpperCase()),
    freeCancellation: parseBoolean(req.query.freeCancellation),
    payAtProperty: parseBoolean(req.query.payAtProperty),

    // Sorting
    sortBy: req.query.sortBy || 'relevance',

    // Pagination
    page: parseInteger(req.query.page) || 1,
    limit: parseInteger(req.query.limit) || 20,
  };

  const userId = getAuthenticatedUserId(req);
  // The destination is returned separately for history/analytics enrichment;
  // searchResults is the public { success, data } response sent to the browser.
  const { destination, searchResults } = await searchUseCases.searchHotels(searchParams, userId);

  // Enrich the stored recent search with the resolved destination so the client
  // can render a city image — the raw query params only carry the free-text
  // city/country and would leave `cityId` null.
  const recentSearchParams = {
    ...searchParams,
    cityId: destination?.city_id ?? null,
    countryId: destination?.country_id ?? null,
    city:
      destination?.type === 'city'
        ? destination?.display_name || searchParams.city
        : searchParams.city,
    country:
      destination?.type === 'country'
        ? destination?.display_name || searchParams.country
        : destination?.country_name || searchParams.country,
  };

  // Start side effects after a successful search. These calls return promises
  // without being awaited here; their failures must not fail the hotel response.
  const analyticsData = {
    ...searchParams,
    destinationId: destination?.id,
    destinationType: destination?.type,
    destination_type: destination?.type,
  };
  if (userId) {
    // 1) Store recent search in Redis
    searchUseCases
      .recordRecentSearch(userId, recentSearchParams)
      .catch((err) => logger.error({ err: err.message }, 'Failed to store recent search in Redis'));

    // 2) Publish analytics log
    searchUseCases
      .saveSearchLog(analyticsData, userId, {
        resultCount: searchResults?.data?.pagination?.total || 0,
        searchTimeMs: searchResults?.data?.search_metadata?.search_time_ms || 0,
      })
      .catch((err) => {
        logger.error('Failed to publish search log:', err);
      });
  } else {
    // Anonymous users: analytics only, no per-user history
    searchUseCases
      .saveSearchLog(analyticsData, null, {
        resultCount: searchResults?.data?.pagination?.total || 0,
        searchTimeMs: searchResults?.data?.search_metadata?.search_time_ms || 0,
      })
      .catch((err) => {
        logger.error('Failed to publish search log:', err);
      });
  }

  res.status(200).json(searchResults);
};

/**
 * GET /api/v1/search/geo/ip
 * Approximate location for the calling network.
 *
 * Prefers Cloudflare visitor-location headers and never returns the raw IP.
 * City-level at best; callers must treat it as a hint, not a precise fix.
 */
const getIpLocation = async (req, res) => {
  const ip = req.ip || req.connection?.remoteAddress || '';
  const location = await searchUseCases.getIpLocation(ip, req.headers);

  // Private: the hint is derived from the caller's network, so shared caches
  // must not reuse it across visitors.
  res.set?.('Cache-Control', 'private, max-age=3600');
  res.status(200).json({ success: true, data: location });
};

/**
 * GET /api/v1/search/hotels/:hotelId/availability
 * Check availability for a specific hotel
 *
 * Query params: checkIn, checkOut, adults, children, rooms
 */
const getHotelAvailability = async (req, res) => {
  const { hotelId } = req.params;

  const params = {
    checkIn: req.query.checkIn,
    checkOut: req.query.checkOut,
    adults: req.query.adults ? parseInt(req.query.adults, 10) : undefined,
    children: req.query.children ? parseInt(req.query.children, 10) : undefined,
    rooms: req.query.rooms ? parseInt(req.query.rooms, 10) : undefined,
  };

  const result = await searchUseCases.getHotelAvailability(hotelId, params);

  res.status(200).json(result);
};

/**
 * GET /api/v1/search/deals
 * Public home-page deals feed. Defaults to a sample stay when dates are absent.
 */
const getHotelDeals = async (req, res) => {
  const result = await searchUseCases.getHotelDeals(
    {
      limit: req.query.limit ? parseInt(req.query.limit, 10) : 8,
      checkIn: req.query.checkIn,
      checkOut: req.query.checkOut,
      adults: req.query.adults ? parseInt(req.query.adults, 10) : 2,
      children: req.query.children ? parseInt(req.query.children, 10) : 0,
      rooms: req.query.rooms ? parseInt(req.query.rooms, 10) : 1,
    },
    getAuthenticatedUserId(req)
  );

  res.set('Cache-Control', req.user?.id ? 'private, max-age=30' : 'public, max-age=60');
  res.status(200).json(result);
};

/**
 * GET /api/v1/search/autocomplete
 * Get autocomplete suggestions for hotel names
 *
 * Query params: query (required), limit
 */
const getAutocompleteSuggestions = async (req, res) => {
  const { query, limit } = req.query;

  const result = await searchUseCases.getAutocompleteSuggestions(
    query,
    limit ? parseInt(limit, 10) : 10
  );

  res.status(200).json(result);
};

/**
 * GET /api/v1/search/destinations/autocomplete
 * Get autocomplete suggestions for destinations (cities and countries)
 *
 * Query params: query (required), limit
 */
const getDestinationAutocomplete = async (req, res) => {
  const { query, limit } = req.query;

  const result = await searchUseCases.getDestinationAutocomplete(
    query,
    limit ? parseInt(limit, 10) : 10
  );

  res.status(200).json(result);
};

/**
 * POST /api/v1/search/log
 * Save search information to search logs (optional, for analytics)
 */
const saveSearchInformation = async (req, res) => {
  const userId = getAuthenticatedUserId(req);
  const searchData = req.body;

  const result = await searchUseCases.saveSearchLog(searchData, userId, req.body.metadata || {});

  res.status(201).json({
    success: true,
    data: {
      message: 'Search log published for analytics',
      eventId: result?.eventId,
    },
  });
};

/**
 * GET /api/v1/search/destinations/trending
 * Get top popular/trending destinations from the analytics module
 */
const getTrendingDestinations = async (req, res) => {
  const { limit, days } = req.query;

  const destinations = await searchUseCases.getTrendingDestinations({
    limit: limit ? parseInt(limit, 10) : 5,
    days: days ? parseInt(days, 10) : 30,
  });

  res.status(200).json({
    success: true,
    data: {
      destinations,
    },
  });
};

/**
 * GET /api/v1/search/recent
 * Get recent hotel search queries for authenticated user (from Redis)
 */
const getRecentSearches = async (req, res) => {
  const userId = req.user.id;
  const { limit } = req.query;

  const searches = await searchUseCases.getRecentSearches(userId, limit ? parseInt(limit, 10) : 10);

  res.status(200).json({
    success: true,
    data: {
      searches,
    },
  });
};

const searchMapHotels = async (req, res) => {
  const boundsKeys = ['north', 'south', 'east', 'west'];
  const hasBounds = boundsKeys.every((key) => {
    const value = req.query[key];
    return value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value));
  });

  const params = {
    ...req.query,
    mapSearch: true,
    page: 1,
    limit: 200,
    ...(hasBounds
      ? {
          bounds: Object.fromEntries(boundsKeys.map((key) => [key, Number(req.query[key])])),
        }
      : {}),
    latitude: parseNumber(req.query.latitude),
    longitude: parseNumber(req.query.longitude),
    radius: parseNumber(req.query.radius),
    hotelClass: parseList(req.query.hotelClass, parseInteger),
    amenities: parseList(req.query.amenities, (item) => item.toUpperCase()),
  };
  const { searchResults } = await searchUseCases.searchHotels(params, getAuthenticatedUserId(req));
  const { hotels, pagination } = searchResults.data;
  res.json({
    success: true,
    data: {
      hotels: hotels.map(({ available_rooms, selected_offer, ...hotel }) => hotel),
      total: pagination.total,
      hasMore: pagination.hasNextPage,
      limit: 200,
    },
  });
};

module.exports = {
  searchMapHotels,
  searchHotels,
  getIpLocation,
  getHotelAvailability,
  getHotelDeals,
  getAutocompleteSuggestions,
  getDestinationAutocomplete,
  saveSearchInformation,
  getRecentSearches,
  getTrendingDestinations,
};
