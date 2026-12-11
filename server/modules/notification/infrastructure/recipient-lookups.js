const {
  Hotels,
  HotelUsers,
  Roles,
  Bookings,
  Reviews,
  ReviewReplies,
  users,
  UserRoles,
} = require('@platform/database');
const { NAMESPACES, rooms } = require('@platform/realtime/targets');

const { DEFAULT_NOTIFICATION_LOCALE, isSupportedLocale } = require('@constants/notifications');

const PROPERTY_ROLES = ['owner', 'manager'];

function normalizeLocale(value) {
  return isSupportedLocale(value) ? value : DEFAULT_NOTIFICATION_LOCALE;
}

function displayName(user) {
  if (!user) return null;
  return [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || null;
}

async function getUserRecipient(userId) {
  if (!userId) return null;
  const user = await users.findByPk(userId, {
    attributes: ['id', 'email', 'first_name', 'last_name', 'preferred_locale'],
  });
  if (!user) return null;

  return {
    userId: user.id,
    email: user.email || null,
    name: displayName(user),
    locale: normalizeLocale(user.preferred_locale),
  };
}

async function getHotelContext(hotelId) {
  if (!hotelId) return null;
  const hotel = await Hotels.findByPk(hotelId, {
    attributes: ['id', 'name', 'timezone'],
  });
  if (!hotel) return null;

  return {
    id: hotel.id,
    name: hotel.name,
    timezone: hotel.timezone || null,
  };
}

async function getHotelMemberships(hotelId) {
  return HotelUsers.findAll({
    where: { hotel_id: hotelId },
    include: [{ model: Roles, as: 'role', attributes: ['name'], required: false }],
    order: [
      ['is_primary_owner', 'DESC'],
      ['created_at', 'ASC'],
    ],
  });
}

/** Primary owner from the current hotel membership model. */
async function resolvePrimaryOwner(hotelId) {
  const memberships = await getHotelMemberships(hotelId);
  if (!memberships.length) return null;

  const primary = memberships.find((membership) => membership.is_primary_owner);
  const owner =
    primary ||
    memberships.find((membership) => membership.role?.name === 'owner') ||
    memberships[0];

  return owner ? owner.user_id : null;
}

/**
 * Recipients for a property-facing notification. Direct personal rooms avoid
 * leaking privileged content through a hotel-wide broadcast.
 */
async function resolveHotelRecipients(hotelId, { roles = PROPERTY_ROLES } = {}) {
  const memberships = await getHotelMemberships(hotelId);
  const selected = memberships.filter((membership) => roles.includes(membership.role?.name));
  const fallback = selected.length ? selected : memberships.slice(0, 1);

  const seen = new Set();
  const userIds = [];
  for (const membership of fallback) {
    if (seen.has(membership.user_id)) continue;
    seen.add(membership.user_id);
    userIds.push(membership.user_id);
  }

  return userIds;
}

async function getBookingContext(bookingId) {
  if (!bookingId) return null;
  const booking = await Bookings.findByPk(bookingId, {
    attributes: [
      'id',
      'booking_code',
      'buyer_id',
      'hotel_id',
      'status',
      'check_in_date',
      'check_out_date',
      'payment_due_at',
      'total_price',
      'currency',
      'guest_details',
    ],
  });
  return booking ? booking.toJSON() : null;
}

async function getBookingByCode(bookingCode) {
  if (!bookingCode) return null;
  const booking = await Bookings.findOne({
    where: { booking_code: bookingCode },
    attributes: [
      'id',
      'booking_code',
      'buyer_id',
      'hotel_id',
      'status',
      'check_in_date',
      'check_out_date',
      'payment_due_at',
      'total_price',
      'currency',
    ],
    order: [['created_at', 'DESC']],
  });
  return booking ? booking.toJSON() : null;
}

/**
 * Personal socket rooms for a recipient: `/user` for guests, `/property` for anyone with
 * a hotel membership, `/admin` for platform admins.
 */
async function resolveSocketTargets(userId) {
  const targets = [];
  const [roleRows, hotelMembershipCount] = await Promise.all([
    UserRoles.findAll({
      where: { user_id: userId },
      include: [{ model: Roles, as: 'role', attributes: ['name'], required: false }],
    }),
    HotelUsers.count({ where: { user_id: userId } }),
  ]);

  const roleNames = new Set(roleRows.map((row) => row.role?.name).filter(Boolean));

  if (roleNames.has('admin') || roleNames.has('user') || roleNames.size === 0) {
    targets.push({
      namespace: NAMESPACES.USER,
      room: rooms.user(userId),
      event: 'notification:new',
    });
  }

  if (hotelMembershipCount > 0) {
    targets.push({
      namespace: NAMESPACES.PROPERTY,
      room: rooms.propertyUser(userId),
      event: 'notification:new',
    });
  }

  if (roleNames.has('admin')) {
    targets.push({
      namespace: NAMESPACES.ADMIN,
      room: rooms.admin(userId),
      event: 'notification:new',
    });
  }

  return targets;
}

async function getReviewContext(reviewId) {
  if (!reviewId) return null;
  const review = await Reviews.findByPk(reviewId, {
    include: [
      { model: users, as: 'user', attributes: ['id', 'first_name', 'last_name'], required: false },
      { model: Hotels, as: 'hotel', attributes: ['id', 'name', 'timezone'], required: false },
    ],
  });
  if (!review) return null;

  const reply = await ReviewReplies.findOne({ where: { review_id: reviewId } });

  return {
    review: review.toJSON(),
    reply: reply ? reply.toJSON() : null,
    reviewerName: displayName(review.user),
    hotelName: review.hotel?.name || null,
    hotelTimezone: review.hotel?.timezone || null,
  };
}

/** Whether a user already has a review for a booking (review CTA eligibility). */
async function hasReviewForBooking(bookingId) {
  if (!bookingId) return false;
  const count = await Reviews.count({ where: { booking_id: bookingId } });
  return count > 0;
}

module.exports = {
  DEFAULT_NOTIFICATION_LOCALE,
  displayName,
  getBookingContext,
  getBookingByCode,
  getHotelContext,
  getReviewContext,
  getUserRecipient,
  hasReviewForBooking,
  resolveHotelRecipients,
  resolvePrimaryOwner,
  resolveSocketTargets,
};
