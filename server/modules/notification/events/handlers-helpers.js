const lookups = require('../infrastructure/recipient-lookups');

const PAYABLE_BOOKING_STATUSES = new Set(['pending', 'pending_payment', 'payment_failed']);

function truncate(value, max = 100) {
  if (!value) return null;
  const text = String(value).trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max)}...`;
}

async function recipient(userId) {
  if (!userId) return null;
  return lookups.getUserRecipient(userId);
}

async function hotelRecipients(hotelId) {
  const ids = await lookups.resolveHotelRecipients(hotelId);
  const recipients = await Promise.all(ids.map((id) => lookups.getUserRecipient(id)));
  return recipients.filter(Boolean);
}

module.exports = { PAYABLE_BOOKING_STATUSES, hotelRecipients, recipient, truncate };
