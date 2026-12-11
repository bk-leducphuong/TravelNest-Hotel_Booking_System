require('dotenv').config({
  path: `.env.${process.env.NODE_ENV}`,
});
const logger = require('./config/logger.config');
const { validateEnv } = require('./config/validate-env');
const createApp = require('./app');
const { startMetricsServer } = require('./platform/metrics');
const PORT = process.env.PORT || 3000;

let httpServer;
let metricsServer;

// Fail fast (production) / warn (otherwise) on missing configuration, instead
// of throwing later when the first request hits the affected code path.
validateEnv({ logger });

createApp()
  .then((app) => {
    httpServer = app.get('httpServer');

    httpServer.listen(PORT, () => {
      logger.info(`Server running on port ${PORT}`);
    });

    // Separate listener so /metrics never goes through the public API surface.
    metricsServer = startMetricsServer();
  })
  .catch((error) => {
    console.error('Failed to start server:', error);
    logger.error({ error }, 'Failed to start server');
    process.exit(1);
  });

async function shutdown(signal) {
  logger.info(`Received ${signal}, shutting down server...`);

  // Disconnect Socket.IO clients before closing HTTP. The Socket.IO server
  // closes the underlying HTTP server itself, which drains in-flight requests;
  // without this, open WebSocket connections keep `httpServer.close()` pending
  // until Kubernetes SIGKILLs the process at the end of the grace period.
  try {
    const { closeRealtime } = require('./platform/realtime');
    await closeRealtime();
  } catch (error) {
    logger.error({ error: error.message }, 'Failed to close Socket.IO server');
  }

  if (metricsServer) {
    await new Promise((resolve) => metricsServer.close(resolve));
  }

  // `closeRealtime()` closes the HTTP server when Socket.IO was initialized.
  // The guard covers shutdown paths where `initSocket()` never ran.
  if (httpServer && httpServer.listening) {
    await new Promise((resolve) => httpServer.close(resolve));
  }

  // Best-effort: hand the last few hundred milliseconds of analytics events to
  // the ingestion queue instead of dropping them with the process.
  try {
    const {
      stopIngestionBuffer,
    } = require('./modules/analytics/application/analytics-ingestion.buffer');
    await stopIngestionBuffer();
  } catch (error) {
    logger.error({ error: error.message }, 'Failed to flush analytics ingestion buffer');
  }

  process.exit(0);
}

['SIGTERM', 'SIGINT'].forEach((signal) => {
  process.once(signal, () => {
    shutdown(signal).catch((error) => {
      logger.error({ error }, 'Server shutdown failed');
      process.exit(1);
    });
  });
});
