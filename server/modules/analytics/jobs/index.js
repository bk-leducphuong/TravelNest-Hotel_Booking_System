const { Queue, Worker } = require('bullmq');
const config = require('@config/bullmq.config');
const logger = require('@config/logger.config');

const { purgeAnalytics } = require('../application/purgeAnalytics');
const { processIngestionBatch } = require('../application/analytics-ingestion.batch');
const {
  ANALYTICS_INGESTION_QUEUE,
  closeIngestionQueue,
  getIngestionQueue,
} = require('../infrastructure/analytics-ingestion.queue');

const QUEUES = {
  ANALYTICS_PURGE: 'analyticsPurge',
  ANALYTICS_INGESTION: ANALYTICS_INGESTION_QUEUE,
};

const REPEAT_EVERY_MS = 60 * 60 * 1000;

const queues = {};

function getQueue(name) {
  if (!queues[name]) {
    queues[name] = new Queue(name, {
      connection: config.connection,
      defaultJobOptions: config.defaultJobOptions,
    });
    queues[name].on('error', (error) =>
      logger.error({ error: error.message, queue: name }, 'Analytics queue error')
    );
  }

  return queues[name];
}

function createPurgeWorker() {
  const worker = new Worker(QUEUES.ANALYTICS_PURGE, () => purgeAnalytics(), {
    ...config.workerOptions,
    concurrency: 1,
  });

  worker.on('error', (error) =>
    logger.error({ error: error.message, worker: worker.name }, 'Analytics purge worker error')
  );
  worker.on('failed', (job, error) =>
    logger.error(
      { jobId: job?.id, worker: worker.name, error: error.message },
      'Analytics purge job failed'
    )
  );

  return worker;
}

/**
 * Ingest batched analytics rows.
 *
 * The API batches events in-process and enqueues one job per flush, so this
 * worker performs a handful of bulk inserts per second instead of one insert
 * per request. That keeps the search path off the analytics write load.
 */
function createIngestionWorker() {
  const worker = new Worker(QUEUES.ANALYTICS_INGESTION, (job) => processIngestionBatch(job.data), {
    ...config.workerOptions,
    concurrency: 2,
  });

  worker.on('error', (error) =>
    logger.error({ error: error.message, worker: worker.name }, 'Analytics ingestion worker error')
  );
  worker.on('failed', (job, error) =>
    logger.error(
      {
        jobId: job?.id,
        worker: worker.name,
        error: error.message,
        searchLogs: job?.data?.searchLogs?.length ?? 0,
        viewEvents: job?.data?.viewEvents?.length ?? 0,
      },
      'Analytics ingestion job failed'
    )
  );

  return worker;
}

async function schedule() {
  await getQueue(QUEUES.ANALYTICS_PURGE).add(
    'purge-expired-analytics',
    {},
    {
      jobId: 'analytics-purge-hourly',
      repeat: { every: REPEAT_EVERY_MS },
      removeOnComplete: true,
    }
  );
}

async function closeQueues() {
  await Promise.all(
    Object.values(queues).map(async (queue) => {
      try {
        await queue.close();
      } catch (error) {
        // Already closed.
      }
    })
  );
  await closeIngestionQueue();
}

module.exports = {
  QUEUES,
  closeQueues,
  createIngestionWorker,
  createPurgeWorker,
  getIngestionQueue,
  getQueue,
  schedule,
};
