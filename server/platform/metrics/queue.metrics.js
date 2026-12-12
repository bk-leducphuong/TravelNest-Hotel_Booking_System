const { getMetrics } = require('./registry');

/**
 * Record job duration from BullMQ's own timestamps.
 *
 * `processedOn` and `finishedOn` are set for each attempt, so this measures the
 * handler itself and excludes time spent waiting in the queue. Failed
 * attempts are recorded with `status="failed"`.
 *
 * Queue wait is `processedOn - timestamp`: enqueue (or scheduled delay) to the
 * start of the attempt. A delayed job legitimately contributes its delay, which
 * is why the metric is labelled "wait", not "backlog".
 */
function observeJob(worker, job, status, metrics = getMetrics()) {
  const queue = worker.name || 'unknown';

  if (job && typeof job.processedOn === 'number' && typeof job.timestamp === 'number') {
    const waitSeconds = (job.processedOn - job.timestamp) / 1000;
    if (Number.isFinite(waitSeconds) && waitSeconds >= 0) {
      metrics.jobWait.observe({ queue, job_name: job.name || 'unknown' }, waitSeconds);
    }
  }

  metrics.jobOutcomes.inc({ queue, status });

  if (!job || typeof job.processedOn !== 'number' || typeof job.finishedOn !== 'number') {
    return;
  }

  const seconds = (job.finishedOn - job.processedOn) / 1000;
  if (!Number.isFinite(seconds) || seconds < 0) {
    return;
  }

  metrics.jobDuration.observe(
    {
      queue,
      job_name: job.name || 'unknown',
      status,
    },
    seconds
  );
}

/**
 * Attach duration metrics to a BullMQ worker.
 *
 * Listeners are additive: the worker's own logging handlers keep working.
 *
 * @param {object} worker BullMQ Worker
 * @param {string} [queueName] override when `worker.name` was not set
 * @returns {object} the same worker
 */
function instrumentWorker(worker, queueName, metrics = getMetrics()) {
  if (!worker || typeof worker.on !== 'function' || worker.__travelnestMetricsInstrumented) {
    return worker;
  }

  if (queueName && !worker.name) {
    worker.name = queueName;
  }

  worker.on('completed', (job) => observeJob(worker, job, 'completed', metrics));
  worker.on('failed', (job) => observeJob(worker, job, 'failed', metrics));
  worker.on('stalled', () => {
    metrics.jobOutcomes.inc({ queue: worker.name || 'unknown', status: 'stalled' });
  });

  worker.__travelnestMetricsInstrumented = true;

  return worker;
}

module.exports = {
  instrumentWorker,
  observeJob,
};
