const { initSocket, closeRealtime, getIO, getSocketStats } = require('./server');

/**
 * Realtime platform component - API server bootstrap.
 *
 * Business modules publish through `@platform/realtime/publisher`; this module
 * only owns the Socket.IO server, the Redis adapter, and namespace auth.
 * Keeping the two entry points separate lets the worker import the publisher
 * without loading socket.io or any namespace handlers.
 */

module.exports = {
  initSocket,
  closeRealtime,
  getIO,
  getSocketStats,
};
