const client = require('prom-client');

/**
 * Shared histogram buckets, in seconds.
 *
 * One set covers everything this process measures: sub-millisecond Redis
 * calls, ~10ms MySQL reads, hundreds of milliseconds for search, and
 * multi-second booking writes. A single set keeps the series count bounded
 * and makes `histogram_quantile` results comparable across metrics.
 */
const DEFAULT_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 0.75, 1, 2, 3, 5, 10];

/** Job durations are coarser: cron-style workers run for seconds. */
const JOB_BUCKETS = [0.01, 0.05, 0.1, 0.5, 1, 2, 5, 10, 30, 60, 300];

/**
 * Build an isolated metrics registry.
 *
 * Tests and one-off scripts use the factory so they never collide with the
 * process-wide registry (prom-client throws on duplicate metric names).
 *
 * @param {{ collectDefault?: boolean }} [options]
 */
function createMetrics({ collectDefault = true } = {}) {
  const registry = new client.Registry();

  if (collectDefault) {
    client.collectDefaultMetrics({ register: registry });
  }

  const httpDuration = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration, labelled by the resolved Express route pattern',
    labelNames: ['method', 'route'],
    buckets: DEFAULT_BUCKETS,
    registers: [registry],
  });

  const httpRequests = new client.Counter({
    name: 'http_requests_total',
    help: 'HTTP requests, labelled by the resolved Express route pattern and status class',
    labelNames: ['method', 'route', 'status_class'],
    registers: [registry],
  });

  const dbDuration = new client.Histogram({
    name: 'db_query_duration_seconds',
    help: 'Sequelize query duration in seconds',
    labelNames: ['operation'],
    buckets: DEFAULT_BUCKETS,
    registers: [registry],
  });

  const redisDuration = new client.Histogram({
    name: 'redis_command_duration_seconds',
    help: 'Redis command duration in seconds',
    labelNames: ['command'],
    buckets: DEFAULT_BUCKETS,
    registers: [registry],
  });

  const jobDuration = new client.Histogram({
    name: 'job_duration_seconds',
    help: 'BullMQ job processing duration in seconds',
    // `job` is reserved by Prometheus for the scrape target (travelnest-worker);
    // using it here would overwrite the target label with the BullMQ job name.
    labelNames: ['queue', 'job_name', 'status'],
    buckets: JOB_BUCKETS,
    registers: [registry],
  });

  // Queue wait is separate from attempt duration: a job can wait minutes and
  // then run for milliseconds. Mixing them hides backlog behind fast handlers.
  const jobWait = new client.Histogram({
    name: 'bullmq_job_wait_seconds',
    help: 'Time from enqueue to the start of a BullMQ attempt, including scheduled delay',
    labelNames: ['queue', 'job_name'],
    buckets: [0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300, 900, 1800],
    registers: [registry],
  });

  const jobOutcomes = new client.Counter({
    name: 'bullmq_job_outcomes_total',
    help: 'BullMQ attempts by outcome; retries appear as failed attempts before a later outcome',
    labelNames: ['queue', 'status'],
    registers: [registry],
  });

  // Booking flow. `flow` is the payment policy: prepay or pay_at_property.
  const bookingCheckoutDuration = new client.Histogram({
    name: 'booking_checkout_duration_seconds',
    help: 'Time from room hold creation to the pending booking row being created',
    labelNames: ['flow'],
    buckets: [1, 2, 5, 10, 15, 30, 60, 120, 300, 600],
    registers: [registry],
  });

  const bookingConfirmationDuration = new client.Histogram({
    name: 'booking_confirmation_duration_seconds',
    help: 'Time from room hold creation to the booking being confirmed (includes the time the guest spends paying)',
    labelNames: ['flow'],
    buckets: [10, 30, 60, 120, 300, 600, 900, 1800, 3600],
    registers: [registry],
  });

  const bookingConfirmationProcessing = new client.Histogram({
    name: 'booking_confirmation_processing_seconds',
    help: 'Time spent processing a payment-succeeded webhook before commit',
    labelNames: ['flow'],
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30],
    registers: [registry],
  });

  const notificationEvents = new client.Counter({
    name: 'notification_events_total',
    help: 'Notification source events, labelled by consumer and outcome',
    labelNames: ['consumer', 'outcome'],
    registers: [registry],
  });

  const notificationDeliveries = new client.Counter({
    name: 'notification_delivery_attempts_total',
    help: 'Notification delivery attempts, labelled by channel and outcome',
    labelNames: ['channel', 'status'],
    registers: [registry],
  });

  const notificationOutstanding = new client.Gauge({
    name: 'notification_delivery_outstanding',
    help: 'Delivery rows still pending, retrying or processing',
    registers: [registry],
  });

  const keycloakSyncUnresolved = new client.Gauge({
    name: 'keycloak_user_sync_unresolved_issues',
    help: 'Unresolved Keycloak/MySQL user drift issues from the last sync run',
    registers: [registry],
  });

  const keycloakSyncRepairs = new client.Counter({
    name: 'keycloak_user_sync_repairs_total',
    help: 'Safe Keycloak/MySQL user drift repairs, labelled by action',
    labelNames: ['action'],
    registers: [registry],
  });

  const analyticsLocationEvents = new client.Counter({
    name: 'analytics_location_events_total',
    help: 'Geolocation funnel events, labelled by event, source and outcome',
    labelNames: ['event', 'source', 'outcome'],
    registers: [registry],
  });

  const analyticsDirectionsClicks = new client.Counter({
    name: 'analytics_directions_clicks_total',
    help: 'Directions clicks, labelled by mode, source and outcome',
    labelNames: ['mode', 'source', 'outcome'],
    registers: [registry],
  });

  // Acquisition latency is separate from connection *state*: the gauges in
  // pool.metrics.js say how many waiters exist at scrape time, this histogram
  // says how long they waited.
  const poolAcquisitionDuration = new client.Histogram({
    name: 'db_pool_acquisition_duration_seconds',
    help: 'Time to obtain a Sequelize connection, including pool wait and connection creation',
    buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60],
    registers: [registry],
  });

  const poolAcquisitionErrors = new client.Counter({
    name: 'db_pool_acquisition_errors_total',
    help: 'Failed Sequelize connection acquisitions, by bounded reason',
    labelNames: ['reason'],
    registers: [registry],
  });

  return {
    registry,
    httpDuration,
    httpRequests,
    dbDuration,
    redisDuration,
    jobDuration,
    jobWait,
    jobOutcomes,
    bookingCheckoutDuration,
    bookingConfirmationDuration,
    bookingConfirmationProcessing,
    notificationEvents,
    notificationDeliveries,
    notificationOutstanding,
    keycloakSyncUnresolved,
    keycloakSyncRepairs,
    analyticsLocationEvents,
    analyticsDirectionsClicks,
    poolAcquisitionDuration,
    poolAcquisitionErrors,
  };
}

let defaultMetrics;

/**
 * Process-wide registry, created on first use.
 */
function getMetrics() {
  if (!defaultMetrics) {
    defaultMetrics = createMetrics();
  }

  return defaultMetrics;
}

module.exports = {
  DEFAULT_BUCKETS,
  JOB_BUCKETS,
  createMetrics,
  getMetrics,
};
