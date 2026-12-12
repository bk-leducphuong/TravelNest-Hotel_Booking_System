const guestRoutes = require('./guest.routes');
const adminRoutes = require('./admin.routes');
const { recomputeHotelRatingSummary } = require('./services/recomputeHotelRatingSummary');
const ratingSummaryRepository = require('./repositories/rating-summary.repository');
const { registerReviewSubscribers } = require('./events/subscribers');

// Register once per process (guarded).
registerReviewSubscribers();

/**
 * Review module - public interface.
 *
 * Other modules may only use what is exported here. They must not import the
 * module's repositories or models directly.
 */

/**
 * Read the rating projection for a hotel (used by Catalog/search/dashboards).
 */
async function getHotelRatingSummary(hotelId) {
  const summary = await ratingSummaryRepository.findByHotelId(hotelId);
  if (!summary) {
    return null;
  }
  return summary.toJSON ? summary.toJSON() : summary;
}

module.exports = {
  guestRoutes,
  adminRoutes,
  getHotelRatingSummary,
  recomputeHotelRatingSummary,
};
