/**
 * API-process realtime transport.
 *
 * Emits through the local Socket.IO server. The Redis adapter attached in
 * `../server.js` forwards the packet to every API pod, so business modules do
 * not need to know how many replicas exist.
 */
function createSocketIoTransport(io) {
  if (!io || typeof io.of !== 'function') {
    throw new Error('createSocketIoTransport requires a Socket.IO server');
  }

  return {
    name: 'socket-io',
    async publish({ targets, event, payload }) {
      for (const target of targets) {
        const namespace = io.of(target.namespace);
        if (target.room) {
          namespace.to(target.room).emit(event, payload);
        } else {
          namespace.emit(event, payload);
        }
      }
    },
  };
}

module.exports = { createSocketIoTransport };
