const adminRoutes = require('./admin.routes');
const guestRoutes = require('./guest.routes');
const jobs = require('./jobs');
const { reconcilePromotionReservations } = require('./services/reconcilePromotionReservations');
const { listDealCandidates } = require('./services/listDealCandidates');

const { resolveQuotePromotion } = require('./services/resolveQuotePromotion');
const { applyAutomaticOffersToHotelOffers } = require('./services/applyAutomaticOffers');
const {
  reservePromotion,
  redeemPromotion,
  releasePromotion,
  releasePromotionInTransaction,
} = require('./services/lifecycle');
const {
  getPromotion,
  listPromotions,
  createPromotion,
  updatePromotion,
  activatePromotion,
  pausePromotion,
  archivePromotion,
  listRedemptions,
} = require('./services/managePromotions');
const { toMinor, fromMinor, allocateMinor } = require('./rules/money');
const { hashPricing } = require('./rules/fingerprint');
const { normalizeCode, toSummary, getHotelLocalDate } = require('./rules/promotion');

/**
 * Promotion module - public interface.
 *
 * Owns promotion terms, eligibility, selection, redemptions and the hotel-admin
 * management surface. Booking, search and catalog reach it only through this
 * module; they never import its models or repositories.
 */
module.exports = {
  adminRoutes,
  guestRoutes,
  jobs,
  reconcilePromotionReservations,

  // Pricing engine shared by search/listing/checkout.
  resolveQuotePromotion,
  applyAutomaticOffersToHotelOffers,
  listDealCandidates,
  toMinor,
  fromMinor,
  allocateMinor,
  hashPricing,
  normalizeCode,
  toSummary,
  getHotelLocalDate,

  // Transactional lifecycle (booking/payment call these with their transaction).
  reservePromotion,
  redeemPromotion,
  releasePromotion,
  releasePromotionInTransaction,

  // Hotel administration.
  getPromotion,
  listPromotions,
  createPromotion,
  updatePromotion,
  activatePromotion,
  pausePromotion,
  archivePromotion,
  listRedemptions,
};
