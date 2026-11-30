/**
 * Locale-aware formatting helpers for notification templates.
 *
 * Domain formatting stays outside translation strings: money keeps an explicit
 * currency, dates keep an explicit time zone, and identifiers are never
 * reformatted.
 */

const DEFAULT_LOCALE = 'en';

function normalizeLocale(locale) {
  return locale === 'vi' ? 'vi' : DEFAULT_LOCALE;
}

function toNumber(value) {
  if (typeof value === 'number') return value;
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Format a major-unit amount (e.g. `12.5` USD) for display.
 * Returns "USD 12.50" if Intl cannot handle the currency code.
 */
function formatMoney(amount, currency, locale) {
  const numeric = toNumber(amount);
  const code = String(currency || 'USD').toUpperCase();
  if (numeric === null) return `${code} —`;

  try {
    return new Intl.NumberFormat(normalizeLocale(locale), {
      style: 'currency',
      currency: code,
      currencyDisplay: 'code',
    }).format(numeric);
  } catch (error) {
    return `${code} ${numeric.toFixed(2)}`;
  }
}

function isValidTimeZone(timeZone) {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone }).format(new Date());
    return true;
  } catch (error) {
    return false;
  }
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDateOnly(value) {
  const match = DATE_ONLY.exec(String(value));
  if (!match) return null;
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12));
  return Number.isNaN(date.getTime()) ? null : date;
}

function parseInstant(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Format a calendar date (check-in/check-out). Date-only values are rendered in
 * UTC so a negative/positive offset can never shift the day.
 */
function formatDate(value, { locale, timeZone = 'UTC' } = {}) {
  if (value === null || value === undefined || value === '') return '';

  const dateOnly = parseDateOnly(value);
  const date = dateOnly || parseInstant(value);
  if (!date) return String(value);

  const zone = dateOnly ? 'UTC' : isValidTimeZone(timeZone) ? timeZone : 'UTC';

  try {
    return new Intl.DateTimeFormat(normalizeLocale(locale), {
      timeZone: zone,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(date);
  } catch (error) {
    return date.toISOString().slice(0, 10);
  }
}

/** Format an instant (payment deadline, reminder) in an explicit time zone. */
function formatDateTime(value, { locale, timeZone = 'UTC' } = {}) {
  if (value === null || value === undefined || value === '') return '';

  const date = parseInstant(value);
  if (!date) return String(value);

  const zone = isValidTimeZone(timeZone) ? timeZone : 'UTC';

  try {
    return new Intl.DateTimeFormat(normalizeLocale(locale), {
      timeZone: zone,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(date);
  } catch (error) {
    return date.toISOString();
  }
}

module.exports = {
  DEFAULT_LOCALE,
  formatDate,
  formatDateTime,
  formatMoney,
  isValidTimeZone,
  normalizeLocale,
};
