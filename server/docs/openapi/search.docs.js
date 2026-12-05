/**
 * OpenAPI documentation extracted from modules/search/api/guest.routes.js.
 *
 * Kept separate from the router so route files read as routing. swagger-jsdoc
 * discovers this file through the `apis` glob in config/swagger.config.js.
 */

/**
 * @swagger
 * /search/hotels:
 *   get:
 *     summary: Search hotels with MySQL-only architecture
 *     description: |
 *       Search for available hotels using MySQL only: the denormalized
 *       `hotel_search_snapshots` read model filters candidates, then a single
 *       batched inventory query computes availability and the cheapest eligible
 *       room offer for every requested night.
 *
 *       **Search Flow:**
 *       1. Destination resolution (MySQL + normalization/aliases)
 *       2. Candidate hotels filtered in `hotel_search_snapshots`
 *       3. Batched availability + offer selection from `room_inventory`
 *       4. Ranking, facets and pagination over the complete eligible set
 *
 *       Authentication is optional (`optionalAuthenticate`): when a bearer token is supplied
 *       the search is recorded against the user and favourite status is attached to results.
 *     tags:
 *       - Search
 *     parameters:
 *       # Location parameters (at least one required)
 *       - in: query
 *         name: city
 *         schema:
 *           type: string
 *           minLength: 2
 *           maxLength: 100
 *         description: City name (fuzzy search supported)
 *         example: "New York"
 *       - in: query
 *         name: country
 *         schema:
 *           type: string
 *           minLength: 2
 *           maxLength: 100
 *         description: Country name
 *         example: "United States"
 *       - in: query
 *         name: location
 *         schema:
 *           type: string
 *           minLength: 2
 *           maxLength: 100
 *         description: Legacy location text; treated as `city` when `city` is absent
 *       - in: query
 *         name: latitude
 *         schema:
 *           type: number
 *           minimum: -90
 *           maximum: 90
 *         description: Latitude for geo-search (requires longitude)
 *         example: 40.7128
 *       - in: query
 *         name: longitude
 *         schema:
 *           type: number
 *           minimum: -180
 *           maximum: 180
 *         description: Longitude for geo-search (requires latitude)
 *         example: -74.0060
 *       - in: query
 *         name: radius
 *         schema:
 *           type: number
 *           minimum: 1
 *           maximum: 100
 *         description: >-
 *           Optional search radius in kilometers. When coordinates are supplied
 *           without a radius, distance is calculated for ranking/display but the
 *           result set is not restricted.
 *         example: 10
 *       - in: query
 *         name: locationSource
 *         schema:
 *           type: string
 *           enum: [gps, ip]
 *         description: How the coordinates were obtained (browser GPS or IP fallback)
 *
 *       # Date parameters (required)
 *       - in: query
 *         name: checkIn
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *         description: Check-in date (ISO format, must be in future)
 *         example: "2026-03-15"
 *       - in: query
 *         name: checkOut
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *         description: Check-out date (ISO format, must be after checkIn)
 *         example: "2026-03-18"
 *
 *       # Guest parameters (required)
 *       - in: query
 *         name: adults
 *         required: true
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 20
 *         description: Number of adult guests
 *         example: 2
 *       - in: query
 *         name: children
 *         schema:
 *           type: integer
 *           minimum: 0
 *           maximum: 20
 *           default: 0
 *         description: Number of children
 *         example: 1
 *       - in: query
 *         name: rooms
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 10
 *           default: 1
 *         description: Number of rooms needed
 *         example: 1
 *
 *       # Filter parameters (optional)
 *       - in: query
 *         name: minPrice
 *         schema:
 *           type: number
 *           minimum: 0
 *         description: Minimum price per night
 *         example: 100
 *       - in: query
 *         name: maxPrice
 *         schema:
 *           type: number
 *           minimum: 0
 *         description: Maximum price per night
 *         example: 500
 *       - in: query
 *         name: minRating
 *         schema:
 *           type: number
 *           minimum: 0
 *           maximum: 5
 *         description: Minimum average rating
 *         example: 4.0
 *       - in: query
 *         name: hotelClass
 *         schema:
 *           oneOf:
 *             - type: integer
 *               minimum: 1
 *               maximum: 5
 *             - type: array
 *               items:
 *                 type: integer
 *                 minimum: 1
 *                 maximum: 5
 *             - type: string
 *               pattern: '^[1-5](,[1-5])*$'
 *         description: Hotel star rating (1-5), an array of ratings, or a comma-separated string
 *         example: "4,5"
 *       - in: query
 *         name: amenities
 *         schema:
 *           oneOf:
 *             - type: string
 *             - type: array
 *               items:
 *                 type: string
 *         description: Required amenities (comma-separated or array)
 *         example: "FREE_WIFI,POOL,SPA"
 *       - in: query
 *         name: freeCancellation
 *         schema:
 *           type: boolean
 *         description: Filter hotels with free cancellation
 *         example: true
 *       - in: query
 *         name: payAtProperty
 *         schema:
 *           type: boolean
 *         description: Filter hotels that offer a no-prepayment (pay at property) offer
 *         example: true
 *
 *       # Sorting parameters
 *       - in: query
 *         name: sortBy
 *         schema:
 *           type: string
 *           enum: [relevance, price_asc, price_desc, rating, distance, popularity]
 *           default: relevance
 *         description: Sort order for results
 *         example: "rating"
 *
 *       # Pagination parameters
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *         description: Page number
 *         example: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 100
 *           default: 20
 *         description: Results per page
 *         example: 20
 *     responses:
 *       200:
 *         description: Search results
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     hotels:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           hotel_id:
 *                             type: string
 *                             format: uuid
 *                           hotel_name:
 *                             type: string
 *                           city:
 *                             type: string
 *                           country:
 *                             type: string
 *                           latitude:
 *                             type: number
 *                           longitude:
 *                             type: number
 *                           distance_km:
 *                             type: number
 *                             nullable: true
 *                           avg_rating:
 *                             type: number
 *                           review_count:
 *                             type: integer
 *                           hotel_class:
 *                             type: integer
 *                           amenity_codes:
 *                             type: array
 *                             items:
 *                               type: string
 *                           has_free_cancellation:
 *                             type: boolean
 *                           has_pay_at_property:
 *                             type: boolean
 *                           payment_policy:
 *                             type: string
 *                             enum: [prepay, pay_at_property]
 *                           primary_image_url:
 *                             type: string
 *                             nullable: true
 *                           total_bookings:
 *                             type: integer
 *                           view_count:
 *                             type: integer
 *                           min_price_for_dates:
 *                             type: number
 *                             description: Minimum price for selected date range
 *                           min_price_per_night:
 *                             type: number
 *                             nullable: true
 *                           total_available_rooms:
 *                             type: integer
 *                           available_rooms:
 *                             type: array
 *                             items:
 *                               type: object
 *                               properties:
 *                                 room_id:
 *                                   type: string
 *                                 room_type:
 *                                   type: string
 *                                 max_guests:
 *                                   type: integer
 *                                 price_per_night:
 *                                   type: number
 *                                 total_price:
 *                                   type: number
 *                                 available_rooms:
 *                                   type: integer
 *                                 payment_policy:
 *                                   type: string
 *                                   enum: [prepay, pay_at_property]
 *                     pagination:
 *                       type: object
 *                       properties:
 *                         page:
 *                           type: integer
 *                         limit:
 *                           type: integer
 *                         total:
 *                           type: integer
 *                         totalPages:
 *                           type: integer
 *                         hasNextPage:
 *                           type: boolean
 *                         hasPrevPage:
 *                           type: boolean
 *                     filters_applied:
 *                       type: object
 *                     search_metadata:
 *                       type: object
 *                       properties:
 *                         provider:
 *                           type: string
 *                           enum: [mysql]
 *                         candidates:
 *                           type: integer
 *                           description: Number of candidate hotels before availability filtering
 *                         available_hotels:
 *                           type: integer
 *                           description: Number of hotels with availability
 *                         search_time_ms:
 *                           type: integer
 *                           description: Total search time in milliseconds
 *                         timestamp:
 *                           type: string
 *                           format: date-time
 *       400:
 *         description: Validation error
 *       500:
 *         description: Server error
 */

/**
 * @swagger
 * /search/hotels/{hotelId}/availability:
 *   get:
 *     summary: Check availability for a specific hotel
 *     description: Get detailed availability and room information for a specific hotel and date range
 *     tags:
 *       - Search
 *     parameters:
 *       - in: path
 *         name: hotelId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: Hotel UUID
 *         example: "019c4592-457b-7872-9e2f-2a50ff6b9bbf"
 *       - in: query
 *         name: checkIn
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *         description: Check-in date (ISO format)
 *         example: "2026-03-15"
 *       - in: query
 *         name: checkOut
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *         description: Check-out date (ISO format)
 *         example: "2026-03-18"
 *       - in: query
 *         name: adults
 *         required: true
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 20
 *         description: Number of adults
 *         example: 2
 *       - in: query
 *         name: children
 *         schema:
 *           type: integer
 *           minimum: 0
 *           maximum: 20
 *           default: 0
 *         description: Number of children
 *         example: 0
 *       - in: query
 *         name: rooms
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 10
 *           default: 1
 *         description: Number of rooms
 *         example: 1
 *     responses:
 *       200:
 *         description: Hotel availability details
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     hotel:
 *                       type: object
 *                       description: Hotel details from snapshot
 *                     availability:
 *                       type: object
 *                       properties:
 *                         is_available:
 *                           type: boolean
 *                         available_rooms:
 *                           type: array
 *                           items:
 *                             type: object
 *                         total_available_rooms:
 *                           type: integer
 *                     search_params:
 *                       type: object
 *       404:
 *         description: Hotel not available for selected dates
 *       400:
 *         description: Validation error
 */

/**
 * @swagger
 * /search/autocomplete:
 *   get:
 *     summary: Get autocomplete suggestions for hotel names
 *     description: Returns hotel name suggestions based on user input (MySQL snapshot name columns)
 *     tags:
 *       - Search
 *     parameters:
 *       - in: query
 *         name: query
 *         required: true
 *         schema:
 *           type: string
 *           minLength: 2
 *           maxLength: 100
 *         description: Search query (minimum 2 characters)
 *         example: "Grand"
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 20
 *           default: 10
 *         description: Maximum number of suggestions
 *         example: 10
 *     responses:
 *       200:
 *         description: Autocomplete suggestions
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     suggestions:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           text:
 *                             type: string
 *                           score:
 *                             type: number
 *       400:
 *         description: Validation error
 */

/**
 * @swagger
 * /search/destinations/autocomplete:
 *   get:
 *     summary: Get autocomplete suggestions for destinations
 *     description: Returns destination suggestions (cities and countries) based on user input
 *     tags:
 *       - Search
 *     parameters:
 *       - in: query
 *         name: query
 *         required: true
 *         schema:
 *           type: string
 *           minLength: 1
 *           maxLength: 100
 *         description: Destination name prefix
 *         example: "Ha"
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 20
 *           default: 10
 *         description: Maximum number of suggestions
 *     responses:
 *       200:
 *         description: Destination autocomplete suggestions
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     suggestions:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           text:
 *                             type: string
 *                           score:
 *                             type: number
 *       400:
 *         description: Validation error
 */

/**
 * @swagger
 * /search/log:
 *   post:
 *     summary: Save search information to analytics logs
 *     description: |
 *       Records search queries for analytics and personalization. Authentication is optional
 *       (`optionalAuthenticate`): when a bearer token is supplied the search log is attributed
 *       to the user.
 *     tags:
 *       - Search
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - checkIn
 *               - checkOut
 *               - adults
 *             properties:
 *               city:
 *                 type: string
 *               country:
 *                 type: string
 *               checkIn:
 *                 type: string
 *                 format: date
 *               checkOut:
 *                 type: string
 *                 format: date
 *               adults:
 *                 type: integer
 *               children:
 *                 type: integer
 *               rooms:
 *                 type: integer
 *               nights:
 *                 type: integer
 *     responses:
 *       201:
 *         description: Search log created
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     message:
 *                       type: string
 *                       example: Search log published for analytics
 *                     eventId:
 *                       type: string
 *                       format: uuid
 *                       nullable: true
 *       400:
 *         description: Validation error
 */

/**
 * @swagger
 * /search/recent:
 *   get:
 *     summary: Get recent hotel searches
 *     description: Returns recent hotel search queries made by the authenticated user (stored in Redis)
 *     tags:
 *       - Search
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 50
 *           default: 10
 *         description: Maximum number of recent searches to return
 *     responses:
 *       200:
 *         description: List of recent hotel searches
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     searches:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           cityId:
 *                             type: string
 *                             format: uuid
 *                             nullable: true
 *                           countryId:
 *                             type: string
 *                             format: uuid
 *                             nullable: true
 *                           city:
 *                             type: string
 *                             nullable: true
 *                           country:
 *                             type: string
 *                             nullable: true
 *                           latitude:
 *                             type: number
 *                             nullable: true
 *                           longitude:
 *                             type: number
 *                             nullable: true
 *                           radius:
 *                             type: number
 *                             nullable: true
 *                           checkIn:
 *                             type: string
 *                             format: date-time
 *                           checkOut:
 *                             type: string
 *                             format: date-time
 *                           adults:
 *                             type: integer
 *                           children:
 *                             type: integer
 *                           rooms:
 *                             type: integer
 *                           sortBy:
 *                             type: string
 *                           minPrice:
 *                             type: number
 *                             nullable: true
 *                           maxPrice:
 *                             type: number
 *                             nullable: true
 *                           minRating:
 *                             type: number
 *                             nullable: true
 *                           hotelClass:
 *                             type: array
 *                             nullable: true
 *                             items:
 *                               type: integer
 *                           amenities:
 *                             type: array
 *                             nullable: true
 *                             items:
 *                               type: string
 *                           createdAt:
 *                             type: string
 *                             format: date-time
 *                           image:
 *                             type: object
 *                             nullable: true
 *                             properties:
 *                               objectKey:
 *                                 type: string
 *       401:
 *         description: Unauthorized - authentication required
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: false
 *                 message:
 *                   type: string
 */

/**
 * @swagger
 * /search/destinations/trending:
 *   get:
 *     summary: Get trending destinations
 *     description: |
 *       Returns a list of popular/trending destinations (cities) based on analytics data.
 *       Analytics rankings are served by the in-process analytics module and enriched by the API.
 *     tags:
 *       - Search
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 20
 *           default: 5
 *         description: Maximum number of destinations to return
 *       - in: query
 *         name: days
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 365
 *           default: 30
 *         description: Number of days to look back for trending data
 *     responses:
 *       200:
 *         description: List of trending destinations
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     destinations:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                             format: uuid
 *                           type:
 *                             type: string
 *                             enum: [city, country]
 *                           cityId:
 *                             type: string
 *                             format: uuid
 *                             nullable: true
 *                           countryId:
 *                             type: string
 *                             format: uuid
 *                             nullable: true
 *                           displayName:
 *                             type: string
 *                           countryName:
 *                             type: string
 *                             nullable: true
 *                           searchCount:
 *                             type: integer
 *                             description: Number of searches in the period
 *                           uniqueUsers:
 *                             type: integer
 *                           hotelCount:
 *                             type: integer
 *                             description: Number of active hotels in the destination
 *                           images:
 *                             type: object
 *                             nullable: true
 *                             properties:
 *                               primary:
 *                                 type: object
 *                                 nullable: true
 *                                 properties:
 *                                   id:
 *                                     type: string
 *                                     format: uuid
 *                                   objectKey:
 *                                     type: string
 *                                   width:
 *                                     type: integer
 *                                     nullable: true
 *                                   height:
 *                                     type: integer
 *                                     nullable: true
 *                                   isPrimary:
 *                                     type: boolean
 *       400:
 *         description: Validation error
 */

/**
 * @swagger
 * /search/geo/ip:
 *   get:
 *     summary: Approximate location for the calling network
 *     description: >
 *       City/country-level hint derived from Cloudflare visitor-location
 *       headers. The raw IP is never returned. `available` is false when the
 *       edge did not provide geo headers (for example, local development).
 *     tags:
 *       - Search
 *     responses:
 *       200:
 *         description: Approximate location
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     available:
 *                       type: boolean
 *                     country:
 *                       type: string
 *                       nullable: true
 *                     region:
 *                       type: string
 *                       nullable: true
 *                     city:
 *                       type: string
 *                       nullable: true
 *                     latitude:
 *                       type: number
 *                       nullable: true
 *                     longitude:
 *                       type: number
 *                       nullable: true
 *                     source:
 *                       type: string
 *                       enum: [cloudflare, unavailable]
 */

/**
 * @swagger
 * /search/hotels/map:
 *   get:
 *     summary: Search hotels on the map
 *     description: >
 *       Searches either the visible viewport (`north`/`south`/`east`/`west`)
 *       or a circle around the map center (`latitude`/`longitude`/`radius`).
 *       Supply one of the two location shapes.
 *     tags:
 *       - Search
 *     parameters:
 *       - in: query
 *         name: checkIn
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: checkOut
 *         required: true
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: adults
 *         required: true
 *         schema:
 *           type: integer
 *       - in: query
 *         name: north
 *         schema:
 *           type: number
 *       - in: query
 *         name: south
 *         schema:
 *           type: number
 *       - in: query
 *         name: east
 *         schema:
 *           type: number
 *       - in: query
 *         name: west
 *         schema:
 *           type: number
 *       - in: query
 *         name: latitude
 *         schema:
 *           type: number
 *       - in: query
 *         name: longitude
 *         schema:
 *           type: number
 *       - in: query
 *         name: radius
 *         schema:
 *           type: number
 *           minimum: 1
 *           maximum: 100
 *         description: Radius in kilometers around the map center
 *     responses:
 *       200:
 *         description: Map search results
 *       400:
 *         description: Validation error (invalid area or stay dates)
 */
