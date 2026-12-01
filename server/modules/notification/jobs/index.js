const { Queue, Worker } = require('bullmq');
const config = require('@config/bullmq.config');
const logger = require('@config/logger.config');

const { deliverPending } = require('../application/deliverPending');
const { processInboundEvents } = require('../application/processInboundEvents');
const { scheduleReminders } = require('../application/scheduleReminders');

const QUEUES = {
  DELIVERY: 'notificationDelivery',
  INBOUND: 'notificationInbound',
  REMINDERS: 'notificationReminders',
};

const queues = {};

function getQueue(name) {
  if (!queues[name]) {
    queues[name] = new Queue(name, {
      connection: config.connection,
      defaultJobOptions: config.defaultJobOptions,
    });
    queues[name].on('error', (error) =>
      logger.error({ error: error.message, queue: name }, 'Notification queue error')
    );
  }
  return queues[name];
}

function attachLogging(worker) {
  worker.on('error', (error) =>
    logger.error({ error: error.message, worker: worker.name }, 'Notification worker error')
  );
  worker.on('failed', (job, error) =>
    logger.error(
      { jobId: job?.id, worker: worker.name, error: error.message },
      'Notification job failed'
    )
  );
  return worker;
}

function createDeliveryWorker() {
  return attachLogging(
    new Worker(
      QUEUES.DELIVERY,
      async () => {
        // Drain a few batches per job so a burst is not limited to one batch.
        let total = 0;
        for (let index = 0; index < 5; index += 1) {
          const result = await deliverPending({ limit: 20 });
          total += result.claimed || 0;
          if (!result.claimed || result.claimed < 20) break;
        }
        return { claimed: total };
      },
      { ...config.workerOptions, concurrency: 1 }
    )
  );
}

function createInboundWorker() {
  return attachLogging(
    new Worker(QUEUES.INBOUND, () => processInboundEvents({ limit: 20 }), {
      ...config.workerOptions,
      concurrency: 1,
    })
  );
}

function createRemindersWorker() {
  return attachLogging(
    new Worker(QUEUES.REMINDERS, () => scheduleReminders(), {
      ...config.workerOptions,
      concurrency: 1,
    })
  );
}

/** Wake delivery without making Redis the source of truth. */
async function wakeDelivery() {
  try {
    await getQueue(QUEUES.DELIVERY).add(
      'deliver-pending',
      {},
      { jobId: 'deliver-pending-now', removeOnComplete: true, removeOnFail: true }
    );
  } catch (error) {
    logger.debug({ error: error.message }, 'Could not enqueue notification delivery wake-up');
  }
}

async function schedule() {
  await getQueue(QUEUES.DELIVERY).add(
    'deliver-pending-poll',
    {},
    { jobId: 'notification-delivery-poll', repeat: { every: 5000 } }
  );
  await getQueue(QUEUES.INBOUND).add(
    'process-inbound-poll',
    {},
    { jobId: 'notification-inbound-poll', repeat: { every: 5000 } }
  );
  await getQueue(QUEUES.REMINDERS).add(
    'schedule-reminders',
    {},
    { jobId: 'notification-reminder-sweep', repeat: { every: 5 * 60 * 1000 } }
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
  createDeliveryWorker,
  createInboundWorker,
  createRemindersWorker,
  getQueue,
  schedule,
  wakeDelivery,
};
