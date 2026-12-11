const { Server } = require('socket.io');
const { createAdapter } = require('@socket.io/redis-adapter');
const logger = require('@config/logger.config');
const redisClient = require('@config/redis.config');
const { ROLES } = require('@constants/roles');
const { REDIS_KEY } = require('./config');

const {
  socketAuthentication,
  socketAuthorization,
  socketPropertyAuthorization,
} = require('./auth');

// Import namespace controllers
const publicController = require('./namespaces/public');
const userController = require('./namespaces/user');
const propertyController = require('./namespaces/property');
const supportController = require('./namespaces/support');
const adminController = require('./namespaces/admin');

let io;
let adapterPubClient;
let adapterSubClient;

/**
 * The adapter calls `publish`/`pSubscribe`/`subscribe` without awaiting them.
 * With node-redis v5 those return promises, so a Redis failure would otherwise
 * become an unhandled rejection and can terminate the API. Attach a catch to
 * every adapter command while keeping the client API (including `quit`) intact.
 */
function guardRedisClient(client, label) {
  const guardedMethods = new Set(['publish', 'pSubscribe', 'subscribe']);

  return new Proxy(client, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (typeof value !== 'function') {
        return value;
      }
      if (!guardedMethods.has(property)) {
        return value.bind(target);
      }

      return (...args) => {
        try {
          const result = value.apply(target, args);
          if (result && typeof result.catch === 'function') {
            result.catch((error) => {
              logger.error(
                { error: error.message, client: label, command: property },
                'Socket.IO Redis adapter command failed'
              );
            });
          }
          return result;
        } catch (error) {
          logger.error(
            { error: error.message, client: label, command: property },
            'Socket.IO Redis adapter command failed'
          );
          return Promise.resolve();
        }
      };
    },
  });
}

/**
 * Attach the Redis adapter so a publish on any API pod reaches clients
 * connected to every API pod. The duplicated clients connect in the background
 * (node-redis queues commands issued while the socket is opening), so a Redis
 * blip cannot block API startup; `/health/ready` already gates traffic on Redis.
 */
function attachRedisAdapter(socketServer) {
  adapterPubClient = guardRedisClient(redisClient.duplicate(), 'pub');
  adapterSubClient = guardRedisClient(redisClient.duplicate(), 'sub');

  const onClientError = (error) => {
    logger.error({ error: error.message }, 'Socket.IO Redis adapter client error');
  };
  adapterPubClient.on('error', onClientError);
  adapterSubClient.on('error', onClientError);

  adapterPubClient.connect().catch(onClientError);
  adapterSubClient.connect().catch(onClientError);

  socketServer.adapter(createAdapter(adapterPubClient, adapterSubClient, { key: REDIS_KEY }));
  logger.info({ key: REDIS_KEY }, 'Socket.IO Redis adapter configured');
}

function normalizeOrigin(value) {
  return String(value || '')
    .trim()
    .replace(/\/+$/, '');
}

/**
 * Browser origins allowed to open a socket. The guest and admin apps are
 * separate origins, so the single CLIENT_HOST value used previously blocked
 * the admin console's `/property` connection.
 */
const allowedSocketOrigins = [
  process.env.CLIENT_HOST,
  process.env.ADMIN_CLIENT_HOST,
  process.env.SUPERADMIN_CLIENT_HOST,
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:8000',
  'http://127.0.0.1:8000',
  'http://localhost:8100',
  'http://127.0.0.1:8100',
  'http://localhost:3000',
]
  .map(normalizeOrigin)
  .filter(Boolean);

/**
 * Initialize Socket.IO server with multiple namespaces
 * @param {http.Server} server - HTTP server instance
 * @returns {Server} Socket.IO server instance
 */
const initSocket = (server) => {
  // Initialize Socket.IO server
  io = new Server(server, {
    cors: {
      origin(origin, callback) {
        if (!origin || allowedSocketOrigins.includes(normalizeOrigin(origin))) {
          return callback(null, true);
        }
        return callback(new Error(`Origin ${origin} is not allowed by socket CORS`));
      },
      methods: ['GET', 'POST'],
      credentials: true,
    },
    connectionStateRecovery: {
      maxDisconnectionDuration: 2 * 60 * 1000, // 2 minutes
      skipMiddlewares: false, // Don't skip auth on reconnection
    },
    pingTimeout: 60000,
    pingInterval: 25000,
    transports: ['websocket', 'polling'],
  });

  logger.info('Socket.IO server initialized');

  attachRedisAdapter(io);

  // ==================== /public Namespace ====================
  // For unauthenticated users (guests browsing the site)
  const publicNamespace = io.of('/public');

  publicNamespace.on('connection', (socket) => {
    logger.info(`Guest connected to /public`, { socketId: socket.id });
    publicController.handleConnection(publicNamespace, socket);
  });

  logger.info('Socket namespace /public configured for GUEST');

  // ==================== /user Namespace ====================
  // For authenticated regular users (customers)
  const userNamespace = io.of('/user');

  userNamespace.use(socketAuthentication);
  userNamespace.use(socketAuthorization([ROLES.USER, ROLES.ADMIN]));

  userNamespace.on('connection', (socket) => {
    logger.info(`User connected to /user`, {
      userId: socket.user.id,
      socketId: socket.id,
    });
    userController.handleConnection(userNamespace, socket);
  });

  logger.info('Socket namespace /user configured for USER');

  // ==================== /property Namespace ====================
  // For hotel owners, managers, and staff
  const propertyNamespace = io.of('/property');

  propertyNamespace.use(socketAuthentication);
  propertyNamespace.use(socketPropertyAuthorization);

  propertyNamespace.on('connection', (socket) => {
    logger.info(`Property user connected to /property`, {
      userId: socket.user.id,
      roles: socket.user.roles,
      socketId: socket.id,
    });
    propertyController.handleConnection(propertyNamespace, socket);
  });

  logger.info('Socket namespace /property configured for OWNER, MANAGER, STAFF');

  // ==================== /support Namespace ====================
  // For support agents
  const supportNamespace = io.of('/support');

  supportNamespace.use(socketAuthentication);
  supportNamespace.use(socketAuthorization([ROLES.SUPPORT_AGENT, ROLES.ADMIN]));

  supportNamespace.on('connection', (socket) => {
    logger.info(`Support agent connected to /support`, {
      userId: socket.user.id,
      socketId: socket.id,
    });
    supportController.handleConnection(supportNamespace, socket);
  });

  logger.info('Socket namespace /support configured for SUPPORT_AGENT');

  // ==================== /admin Namespace ====================
  // For platform administrators
  const adminNamespace = io.of('/admin');

  adminNamespace.use(socketAuthentication);
  adminNamespace.use(socketAuthorization([ROLES.ADMIN]));

  adminNamespace.on('connection', (socket) => {
    logger.info(`Admin connected to /admin`, {
      userId: socket.user.id,
      socketId: socket.id,
    });
    adminController.handleConnection(adminNamespace, socket);
  });

  logger.info('Socket namespace /admin configured for ADMIN');

  // ==================== Global Error Handling ====================
  io.on('error', (error) => {
    logger.error('Socket.IO server error:', error);
  });

  logger.info(
    'Socket.IO server ready with 5 namespaces: /public, /user, /property, /support, /admin'
  );

  return io;
};

/**
 * Get Socket.IO server instance
 * @returns {Server} Socket.IO server instance
 * @throws {Error} If Socket.IO is not initialized
 */
const getIO = () => {
  if (!io) {
    throw new Error('Socket.IO not initialized! Call initSocket() first.');
  }
  return io;
};

/**
 * Get all connected sockets count
 * @returns {Object} Socket counts by namespace
 */
const getSocketStats = async () => {
  try {
    const io = getIO();
    const namespaces = ['/public', '/user', '/property', '/support', '/admin'];

    const stats = {};

    for (const nsName of namespaces) {
      const namespace = io.of(nsName);
      const sockets = await namespace.fetchSockets();
      stats[nsName] = sockets.length;
    }

    return stats;
  } catch (error) {
    logger.error('Failed to get socket stats:', error);
    return {};
  }
};

/**
 * Close the Socket.IO server and disconnect all clients.
 *
 * `io.close()` also closes the underlying HTTP server, so callers must not
 * assume `httpServer.listening` is still true afterwards. This is idempotent
 * and safe to call when `initSocket()` never ran (e.g. an early boot failure).
 */
const closeRealtime = async () => {
  const server = io;
  io = null;

  if (server) {
    await new Promise((resolve) => server.close(resolve));
    logger.info('Socket.IO server closed');
  }

  const clients = [adapterPubClient, adapterSubClient].filter(Boolean);
  adapterPubClient = null;
  adapterSubClient = null;

  await Promise.allSettled(
    clients.map(async (client) => {
      try {
        await client.quit();
      } catch (error) {
        client.disconnect();
      }
    })
  );
};

module.exports = {
  initSocket,
  closeRealtime,
  getIO,
  getSocketStats,
};
