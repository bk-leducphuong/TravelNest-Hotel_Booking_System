const logger = require('@config/logger.config');

const reminderRepository = require('../infrastructure/reminder.repository');
const { recordEvent } = require('../infrastructure/metrics');
const { createFromEvent } = require('./createFromEvent');
const { getHotelContext, getUserRecipient } = require('../infrastructure/recipient-lookups');
const {
  isCheckInReminderDue,
  isPaymentDueReminderDue,
  normalizeDateOnly,
} = require('../domain/reminder-policy');

const CHECK_IN_REMINDER_HOUR = Number(process.env.NOTIFICATION_CHECK_IN_REMINDER_HOUR || 9);
const PAYMENT_DUE_LEAD_MINUTES = Number(process.env.NOTIFICATION_PAYMENT_DUE_LEAD_MINUTES || 15);
const PAYMENT_DUE_MIN_WINDOW_MINUTES = Number(
  process.env.NOTIFICATION_PAYMENT_DUE_MIN_WINDOW_MINUTES || 30
);

function bookingRow(instance) {
  return instance?.toJSON ? instance.toJSON() : instance;
}

async function createReminderIntent({ booking, templateKey, variables, occurrenceKey, eventType }) {
  const recipient = await getUserRecipient(booking.buyer_id);
  if (!recipient) return { skipped: true, reason: 'recipient_missing' };

  const result = await createFromEvent(
    {
      consumerKey: 'reminder',
      eventId: occurrenceKey,
      eventType,
      occurredAt: new Date(),
    },
    [
      {
        templateKey,
        recipient,
        variables,
        deduplicationKey: `${occurrenceKey}:${recipient.userId}`,
        relatedEntityType: 'booking',
        relatedEntityId: booking.id,
      },
    ]
  );

  return { ...result, recipient };
}

async function scheduleCheckInReminders(now = new Date()) {
  const candidates = await reminderRepository.findCheckInCandidates(now);
  const stats = { scanned: candidates.length, sent: 0, skipped: 0 };

  for (const instance of candidates) {
    const booking = bookingRow(instance);
    const hotel = await getHotelContext(booking.hotel_id);
    const checkInDate = normalizeDateOnly(booking.check_in_date);

    if (
      !isCheckInReminderDue({
        now,
        checkInDate,
        timeZone: hotel?.timezone,
        reminderHour: CHECK_IN_REMINDER_HOUR,
      })
    ) {
      stats.skipped += 1;
      continue;
    }

    // Revalidate status immediately before rendering/publishing.
    const current = bookingRow(await reminderRepository.findBookingForReminder(booking.id));
    if (!current || current.status !== 'confirmed') {
      stats.skipped += 1;
      continue;
    }

    const occurrenceKey = `check-in-reminder:${booking.id}:${checkInDate}`;
    const result = await createReminderIntent({
      booking,
      templateKey: 'reminder.check_in.guest',
      variables: {
        bookingCode: booking.booking_code,
        hotelName: hotel?.name || 'the hotel',
        checkInDate,
      },
      occurrenceKey,
      eventType: 'reminder.check_in',
    });

    if (result.skipped) stats.skipped += 1;
    else stats.sent += 1;
    recordEvent('reminder-check-in', result.skipped ? 'skipped' : 'sent');
  }

  return stats;
}

async function schedulePaymentDueReminders(now = new Date()) {
  const candidates = await reminderRepository.findPaymentDueCandidates(
    now,
    PAYMENT_DUE_LEAD_MINUTES
  );
  const stats = { scanned: candidates.length, sent: 0, skipped: 0 };

  for (const instance of candidates) {
    const booking = bookingRow(instance);

    if (
      !isPaymentDueReminderDue({
        now,
        paymentDueAt: booking.payment_due_at,
        bookingCreatedAt: booking.created_at,
        leadMinutes: PAYMENT_DUE_LEAD_MINUTES,
        minimumWindowMinutes: PAYMENT_DUE_MIN_WINDOW_MINUTES,
      })
    ) {
      stats.skipped += 1;
      continue;
    }

    const current = bookingRow(await reminderRepository.findBookingForReminder(booking.id));
    if (
      !current ||
      !['pending', 'pending_payment'].includes(current.status) ||
      !current.payment_due_at ||
      new Date(current.payment_due_at).getTime() <= now.getTime()
    ) {
      stats.skipped += 1;
      continue;
    }

    const dueAt = new Date(current.payment_due_at).toISOString();
    const hotel = await getHotelContext(booking.hotel_id);
    const occurrenceKey = `payment-due-reminder:${booking.id}:${dueAt}`;

    const result = await createReminderIntent({
      booking,
      templateKey: 'reminder.payment_due.guest',
      variables: {
        bookingCode: booking.booking_code,
        paymentDueAt: dueAt,
      },
      occurrenceKey,
      eventType: 'reminder.payment_due',
    });

    if (result.skipped) stats.skipped += 1;
    else stats.sent += 1;
    recordEvent('reminder-payment-due', result.skipped ? 'skipped' : 'sent');

    if (hotel?.timezone && !result.skipped) {
      logger.debug(
        { bookingId: booking.id, timeZone: hotel.timezone },
        'Payment due reminder scheduled'
      );
    }
  }

  return stats;
}

/**
 * Periodic sweep. Durable occurrence keys make repeated runs and multiple
 * workers idempotent; a missed job is repaired by the next sweep.
 */
async function scheduleReminders({ now = new Date() } = {}) {
  const [checkIn, paymentDue] = await Promise.all([
    scheduleCheckInReminders(now),
    schedulePaymentDueReminders(now),
  ]);

  return { checkIn, paymentDue };
}

module.exports = {
  CHECK_IN_REMINDER_HOUR,
  PAYMENT_DUE_LEAD_MINUTES,
  PAYMENT_DUE_MIN_WINDOW_MINUTES,
  scheduleCheckInReminders,
  schedulePaymentDueReminders,
  scheduleReminders,
};
