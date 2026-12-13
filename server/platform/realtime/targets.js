/**
 * Socket.IO namespace and room conventions.
 *
 * Business modules publish through `@platform/realtime/publisher` and should
 * use these helpers instead of hard-coding room strings. The naming must match
 * the rooms joined by the namespace handlers under `./namespaces`.
 */

const NAMESPACES = Object.freeze({
  PUBLIC: '/public',
  USER: '/user',
  PROPERTY: '/property',
  SUPPORT: '/support',
  ADMIN: '/admin',
});

function requireId(value, name) {
  if (value === undefined || value === null || value === '') {
    throw new Error(`${name} is required to build a realtime room`);
  }
  return value;
}

const rooms = Object.freeze({
  user: (userId) => `user_${requireId(userId, 'userId')}`,
  propertyUser: (userId) => `property_user_${requireId(userId, 'userId')}`,
  admin: (userId) => `admin_${requireId(userId, 'userId')}`,
  hotel: (hotelId) => `hotel_${requireId(hotelId, 'hotelId')}`,
  hotelPage: (hotelId) => `hotel_page_${requireId(hotelId, 'hotelId')}`,
  conversation: (conversationId) => `conversation_${requireId(conversationId, 'conversationId')}`,
});

function normalizeNamespace(namespace) {
  if (!namespace) {
    return '/';
  }
  return namespace.startsWith('/') ? namespace : `/${namespace}`;
}

const KNOWN_NAMESPACES = new Set([...Object.values(NAMESPACES), '/']);

function isKnownNamespace(namespace) {
  return KNOWN_NAMESPACES.has(normalizeNamespace(namespace));
}

module.exports = { NAMESPACES, rooms, normalizeNamespace, isKnownNamespace };
