const { Op } = require('sequelize');

const { Bookings } = require('@platform/database');

const BOOKING_ATTRIBUTES = [
  'id',
  'booking_code',
  'buyer_id',
  'hotel_id',
  'status',
  'check_in_date',
  'check_out_date',
  'payment_due_at',
  'created_at',
];

/**
 * Confirmed stays whose check-in is within the next ~2 UTC days. The per-hotel
 * time zone decides the actual local "tomorrow" in the policy check.
 */
async function findCheckInCandidates(now, lookaheadDays = 2) {
  const from = new Date(now);
  from.setUTCDate(from.getUTCDate() - 1);
  const to = new Date(now);
  to.setUTCDate(to.getUTCDate() + lookaheadDays);

  return Bookings.findAll({
    where: {
      status: 'confirmed',
      check_in_date: {
        [Op.gte]: from.toISOString().slice(0, 10),
        [Op.lte]: to.toISOString().slice(0, 10),
      },
    },
    attributes: BOOKING_ATTRIBUTES,
  });
}

/** Bookings whose payment deadline falls inside the reminder lead window. */
async function findPaymentDueCandidates(now, leadMinutes = 15) {
  return Bookings.findAll({
    where: {
      status: { [Op.in]: ['pending', 'pending_payment'] },
      payment_due_at: {
        [Op.gt]: now,
        [Op.lte]: new Date(now.getTime() + leadMinutes * 60 * 1000),
      },
    },
    attributes: BOOKING_ATTRIBUTES,
  });
}

/** Re-read a booking immediately before publishing a reminder. */
async function findBookingForReminder(bookingId) {
  return Bookings.findByPk(bookingId, { attributes: BOOKING_ATTRIBUTES });
}

module.exports = {
  findBookingForReminder,
  findCheckInCandidates,
  findPaymentDueCandidates,
};
