const ApiError = require('@shared/ApiError');
const reviewRepository = require('../repositories/review.repository');

async function getReview(reviewId) {
  const review = await reviewRepository.findById(reviewId);

  if (!review) {
    throw new ApiError(404, 'REVIEW_NOT_FOUND', 'Review not found');
  }

  return review;
}

/**
 * Moderation queue / list. Supports status, hotel, rating range, reply
 * presence and free-text search.
 */
async function listReviews(filters = {}) {
  const result = await reviewRepository.findForModeration(filters);

  return {
    reviews: result.rows,
    page: parseInt(filters.page, 10) || 1,
    limit: Math.min(parseInt(filters.limit, 10) || 20, 100),
    total: result.count,
  };
}

/**
 * Moderation stats for one hotel.
 */
async function getReviewSummary(hotelId) {
  const rows = await reviewRepository.findStatusAndRatingRows(hotelId);

  const byStatus = { published: 0, hidden: 0, deleted: 0 };
  let ratingSum = 0;
  let ratingCount = 0;

  for (const row of rows) {
    if (byStatus[row.status] !== undefined) {
      byStatus[row.status] += 1;
    }
    if (row.status === 'published') {
      const rating = parseFloat(row.rating_overall);
      if (Number.isFinite(rating)) {
        ratingSum += rating;
        ratingCount += 1;
      }
    }
  }

  const repliedCount = await reviewRepository.countRepliesForHotel(hotelId);

  return {
    hotelId,
    totalReviews: rows.length,
    byStatus,
    publishedCount: byStatus.published,
    averageRating: ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 100) / 100 : 0,
    repliedCount,
    unrepliedCount: byStatus.published - repliedCount,
  };
}

module.exports = { getReview, listReviews, getReviewSummary };
