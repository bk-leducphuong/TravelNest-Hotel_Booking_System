const express = require('express');

const reviewModule = require('@modules/review');
const inventoryModule = require('@modules/inventory');
const catalogModule = require('@modules/catalog');
const identityModule = require('@modules/identity');
const paymentModule = require('@modules/payment');
const bookingModule = require('@modules/booking');
const payoutModule = require('@modules/payout');
const promotionModule = require('@modules/promotion');
const messagingModule = require('@modules/messaging');
const meRoutes = require('./admin-session.routes');

const router = express.Router();

/**
 * Admin BFF (back-office API).
 *
 * Thin edge layer for the admin channel. It mounts each module's admin router
 * and owns cross-domain composition. It must not contain domain business rules.
 *
 * Mounted at /api/v1/admin.
 */
router.use('/me', meRoutes);
router.use('/hotels', catalogModule.adminRoutes);
router.use('/hotels', identityModule.hotelStaffAdminRoutes);
router.use('/hotels', promotionModule.adminRoutes);
router.use('/locations', catalogModule.locationAdminRoutes);
router.use('/amenities', catalogModule.amenityAdminRoutes);
router.use('/reviews', reviewModule.adminRoutes);
router.use('/inventory', inventoryModule.adminRoutes);
router.use('/payments', paymentModule.adminRoutes);
router.use('/bookings', bookingModule.adminRoutes);
router.use('/payouts', payoutModule.adminRoutes);
router.use('/conversations', messagingModule.adminRoutes);

module.exports = router;
