const express = require('express');

const { authenticate, requirePermission } = require('@platform/auth/auth.middleware');
const validate = require('@platform/http/validate.middleware');
const { PERMISSIONS } = require('@platform/auth/permissions');

const schema = require('./admin.schema');
const controller = require('./admin.controller');

const router = express.Router();

/**
 * Amenity catalog (mounted at /api/v1/admin/amenities).
 *
 * Shared reference data for the hotel/room amenity pickers. Requires
 * `hotel.read` and no hotel context (amenities are platform-wide).
 */
router.use(authenticate);

router.get(
  '/',
  requirePermission(PERMISSIONS.HOTEL_READ),
  validate(schema.listAmenities),
  controller.listAmenitiesHandler
);

module.exports = router;
