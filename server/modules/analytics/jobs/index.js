const { Queue, Worker } = require('bullmq');
const config = require('@config/bullmq.config');
const logger = require('@config/logger.config');

const { purgeAnalytics } = require('../application/purgeAnalytics');

const QUEUES = {
  ANALYTICS_PURGE: 'analyticsPurge',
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
}

module.exports = {
  QUEUES,
  closeQueues,
  createPurgeWorker,
  getQueue,
  schedule,
};
