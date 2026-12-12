/**
 * Trusted relative route builders for notification action links.
 *
 * Templates never interpolate an arbitrary URL from an event payload. Each
 * audience has a fixed route table; only the `provided` builder accepts an
 * externally supplied link, and that link must be a local absolute path.
 */

const GUEST_ROUTES = {
  bookingDetails: (vars) =>
    `/bookings/${encodeURIComponent(vars.bookingCode || vars.bookingId || '')}`,
  paymentRetry: (vars) =>
    `/bookings/${encodeURIComponent(vars.bookingCode || vars.bookingId || '')}`,
  reviews: () => '/reviews',
  messages: (vars) =>
    vars.conversationId
      ? `/messages?conversationId=${encodeURIComponent(vars.conversationId)}`
      : '/messages',
  accountSettings: () => '/account-settings',
  provided: (vars) => sanitizeRelativeUrl(vars.actionUrl),
};

const PROPERTY_ROUTES = {
  booking: (vars) => `/bookings/${encodeURIComponent(vars.bookingId || '')}`,
  payout: (vars) => `/payouts/${encodeURIComponent(vars.payoutId || '')}`,
  payouts: () => '/payouts',
  payoutSettings: () => '/payouts/connected-accounts',
  review: (vars) => `/reviews/${encodeURIComponent(vars.reviewId || '')}`,
  refunds: () => '/payments/refunds',
  settings: () => '/settings',
  provided: (vars) => sanitizeRelativeUrl(vars.actionUrl),
};

/**
 * Allow only same-origin absolute paths. Reject protocol-relative ("//evil"),
 * absolute URLs and javascript: payloads.
 */
function sanitizeRelativeUrl(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  if (trimmed.startsWith('/\\')) return null;
  if (/[\r\n]/.test(trimmed) || trimmed.includes('\u0000')) return null;
  return trimmed;
}

function buildActionUrl({ audience, route, variables = {} }) {
  if (!route) return null;

  const table = audience === 'property' ? PROPERTY_ROUTES : GUEST_ROUTES;
  const builder = table[route];
  if (!builder) return null;

  return builder(variables);
}

module.exports = {
  GUEST_ROUTES,
  PROPERTY_ROUTES,
  buildActionUrl,
  sanitizeRelativeUrl,
};
