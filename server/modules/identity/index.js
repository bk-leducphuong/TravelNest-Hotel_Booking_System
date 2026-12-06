const identityService = require('./application/identity.service');
const userService = require('./application/user.service');
const {
  extractUserRoles,
  extractUserPermissions,
  extractHotelRoles,
  hasHotelRole,
} = require('./application/user.helpers');
const userRepository = require('./infrastructure/user.repository');
const keycloakUserInfoService = require('./infrastructure/keycloak-userinfo.client');
const keycloakUserSync = require('./jobs/keycloakUserSync');
const authRoutes = require('./api/auth.routes');
const userRoutes = require('./api/user.routes');
const hotelStaffAdminRoutes = require('./api/hotel-staff.routes');

/**
 * Identity module - public interface.
 *
 * Owns users, auth accounts, roles and permissions (tables: users,
 * auth_accounts, roles, permissions, user_roles, role_permissions,
 * saved_hotels, hotel_users, viewed_hotels).
 *
 * `identity` (session/provisioning) and `users` (profile/favorites) are the
 * module's application services; `getFavoriteHotelIds` is a cross-module read
 * used by search.
 */

/** Favorite hotel ids for a user, intersected with the given hotel ids. */
async function getFavoriteHotelIds(userId, hotelIds) {
  return await userRepository.findFavoriteHotelIds(userId, hotelIds);
}

/** Link a user to a hotel as its (primary) owner (used by partner onboarding). */
async function assignHotelOwner(userId, hotelId, options = {}) {
  return await identityService.assignHotelOwner(userId, hotelId, options);
}

/** The hotel a user primarily owns, or null (used by partner onboarding). */
async function getPrimaryHotelIdForUser(userId) {
  return await identityService.getPrimaryHotelIdForUser(userId);
}

/** Whether a user has any membership on a hotel (used to gate join photo uploads). */
async function userHasHotelAccess(userId, hotelId) {
  return await identityService.userHasHotelAccess(userId, hotelId);
}

/** Look up a user by email (used to attach an existing guest to a manual booking). */
async function findUserByEmail(email) {
  return await userRepository.findByEmail(email);
}

module.exports = {
  // HTTP edge (mounted by routes/v1/index.js).
  authRoutes,
  userRoutes,
  // Admin BFF edge (mounted by bff/admin/index.js).
  hotelStaffAdminRoutes,

  getFavoriteHotelIds,

  // Session resolution + Role provisioning (identity.service.js).
  identity: identityService,

  // Profile, avatar, favorites and password (user.service.js).
  users: userService,

  // Keycloak userinfo client (used by the auth middleware).
  keycloak: keycloakUserInfoService,

  // Repeatable Keycloak ↔ MySQL user reconciliation.
  jobs: { keycloakUserSync },

  // User role/permission extraction (used by the realtime socket auth).
  extractUserRoles,
  extractUserPermissions,
  extractHotelRoles,
  hasHotelRole,

  // Hotel ownership (used by partner onboarding).
  assignHotelOwner,
  getPrimaryHotelIdForUser,
  userHasHotelAccess,

  // User lookup (used by manual booking creation).
  findUserByEmail,
};
