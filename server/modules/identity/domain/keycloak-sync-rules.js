/**
 * Pure rules shared by the Keycloak scripts and the reconciliation worker.
 */

const MANAGED_GLOBAL_ROLES = ['user', 'admin', 'support_agent'];

/**
 * Seeded catalog hotels get ownership placeholders, not login identities.
 * These rows must never be swept into Keycloak.
 */
const PLACEHOLDER_OWNER_EMAIL_PATTERN = 'catalog+%@travelnest.local';
const PLACEHOLDER_OWNER_EMAIL_RE = /^catalog\+.+@travelnest\.local$/i;

function normalizeEmail(email) {
  return (
    String(email || '')
      .trim()
      .toLowerCase() || null
  );
}

function isPlaceholderOwnerEmail(email) {
  return PLACEHOLDER_OWNER_EMAIL_RE.test(String(email || '').trim());
}

module.exports = {
  MANAGED_GLOBAL_ROLES,
  PLACEHOLDER_OWNER_EMAIL_PATTERN,
  isPlaceholderOwnerEmail,
  normalizeEmail,
};
