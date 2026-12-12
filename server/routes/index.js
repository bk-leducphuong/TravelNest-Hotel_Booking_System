/**
 * API v1 Routes Index
 * Exports all v1 routes
 */

const express = require('express');
const router = express.Router();

const {
  authLimiter,
  writeLimiter,
  adminReadLimiter,
} = require('@platform/http/rate-limit.middleware');

// Import all route modules
const adminBff = require('@routes/admin.routes');
const reviewModule = require('@modules/review');
const identityModule = require('@modules/identity');
const mediaModule = require('@modules/media');
const analyticsModule = require('@modules/analytics');
const onboardingModule = require('@modules/onboarding');
const notificationModule = require('@modules/notification');
const catalogModule = require('@modules/catalog');
const bookingModule = require('@modules/booking');
const paymentModule = require('@modules/payment');
const searchModule = require('@modules/search');
const promotionModule = require('@modules/promotion');
const messagingModule = require('@modules/messaging');
const superadminModule = require('@modules/superadmin');

// Mount all routes
router.use('/search', searchModule.guestRoutes);
router.use('/hotels', catalogModule.guestRoutes);
router.use('/analytics', analyticsModule.analyticsRoutes);
router.use('/images', mediaModule.imageRoutes);
router.use('/auth', authLimiter, identityModule.authRoutes);
router.use('/join', writeLimiter, onboardingModule.joinRoutes);
router.use('/payments', writeLimiter, paymentModule.guestRoutes);
router.use('/user', identityModule.userRoutes);
router.use('/reviews', reviewModule.guestRoutes);
router.use('/bookings', writeLimiter, bookingModule.guestRoutes);
router.use('/hold', writeLimiter, bookingModule.holdRoutes);
router.use('/promotions', writeLimiter, promotionModule.guestRoutes);
router.use('/conversations', messagingModule.guestRoutes);
router.use('/notifications', notificationModule.notificationRoutes);
router.use('/superadmin', adminReadLimiter, superadminModule.superadminRoutes);
router.use('/admin', adminBff);

module.exports = router;
