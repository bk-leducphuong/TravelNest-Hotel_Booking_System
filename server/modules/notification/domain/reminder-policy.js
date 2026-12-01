/**
 * Pure reminder timing policy.
 *
 * The check-in reminder is due at 09:00 in the hotel's IANA time zone on the
 * day before arrival. Because the candidate query is scoped to that local day,
 * a late restart can still send it before check-in starts, and a restart after
 * midnight never sends a stale reminder. Payment reminders are due 15 minutes
 * before expiry and are skipped for windows shorter than 30 minutes.
 */

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidTimeZone(timeZone) {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone }).format(new Date());
    return true;
  } catch (error) {
    return false;
  }
}

function resolveZone(timeZone) {
  return isValidTimeZone(timeZone) ? timeZone : 'UTC';
}

function localParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: resolveZone(timeZone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .formatToParts(date)
    .reduce((acc, part) => {
      if (part.type !== 'literal') acc[part.type] = part.value;
      return acc;
    }, {});

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour === '24' ? '0' : parts.hour),
    minute: Number(parts.minute),
  };
}

function localDateString(date, timeZone) {
  const { year, month, day } = localParts(date, timeZone);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addDaysToDateString(dateString, days) {
  const match = DATE_ONLY.exec(String(dateString));
  if (!match) return null;
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function normalizeDateOnly(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value);
  const match = DATE_ONLY.exec(text);
  if (match) return text;
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

function isCheckInReminderDue({
  now,
  checkInDate,
  timeZone,
  reminderHour = 9,
  reminderMinute = 0,
}) {
  const checkIn = normalizeDateOnly(checkInDate);
  if (!checkIn) return false;

  const zone = resolveZone(timeZone);
  const parts = localParts(now, zone);
  const today = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
  const tomorrow = addDaysToDateString(today, 1);
  if (checkIn !== tomorrow) return false;

  return (
    parts.hour > reminderHour ||
    (parts.hour === reminderHour && Number(parts.minute || 0) >= reminderMinute)
  );
}

function isPaymentDueReminderDue({
  now,
  paymentDueAt,
  bookingCreatedAt,
  leadMinutes = 15,
  minimumWindowMinutes = 30,
}) {
  if (!paymentDueAt) return false;

  const due = new Date(paymentDueAt);
  if (Number.isNaN(due.getTime())) return false;

  const remaining = due.getTime() - now.getTime();
  if (remaining <= 0 || remaining > leadMinutes * 60 * 1000) return false;

  if (bookingCreatedAt) {
    const created = new Date(bookingCreatedAt);
    if (!Number.isNaN(created.getTime())) {
      const window = due.getTime() - created.getTime();
      if (window < minimumWindowMinutes * 60 * 1000) return false;
    }
  }

  return true;
}

module.exports = {
  addDaysToDateString,
  isCheckInReminderDue,
  isValidTimeZone,
  isPaymentDueReminderDue,
  localDateString,
  localParts,
  normalizeDateOnly,
  resolveZone,
};
