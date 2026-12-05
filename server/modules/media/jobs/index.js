const { Queue, Worker } = require('bullmq');
const config = require('@config/bullmq.config');
const logger = require('@config/logger.config');
const imageProcessingRepository = require('../infrastructure/image-processing.repository');

const { processImage } = require('../application/processImage');
const { processJoinPhoto } = require('../application/processJoinPhoto');
const { processAvatar } = require('../application/processAvatar');

const QUEUES = {
  IMAGE_PROCESS: 'mediaImageProcess',
  JOIN_PHOTO_PROCESS: 'mediaJoinPhotoProcess',
  AVATAR_PROCESS: 'mediaAvatarProcess',
  IMAGE_RECONCILE: 'mediaImageReconcile',
};

const PROCESS_JOB = 'process-image';
const JOIN_PHOTO_JOB = 'process-join-photo';
const AVATAR_JOB = 'process-avatar';
const RECONCILE_JOB = 'reconcile-images';
const RECONCILE_EVERY_MS = 5 * 60 * 1000;
const STUCK_AFTER_MS = 15 * 60 * 1000;
const RECONCILE_BATCH = 100;

const queues = {};

function getQueue(name) {
  if (!queues[name]) {
    queues[name] = new Queue(name, {
      connection: config.connection,
      defaultJobOptions: config.defaultJobOptions,
    });
    queues[name].on('error', (error) =>
      logger.error({ error: error.message, queue: name }, 'Media queue error')
    );
  }

  return queues[name];
}

/** Wake the worker for one image. MySQL remains the source of truth. */
async function enqueueImageProcessing(imageId, { force = false } = {}) {
  const queue = getQueue(QUEUES.IMAGE_PROCESS);
  const existing = await queue.getJob(imageId);

  if (existing) {
    const state = await existing.getState();
    if (state !== 'failed') {
      return existing;
    }

    // A failed job with the same id would block a reconcile retry.
    await existing.remove();
  }

  return queue.add(
    PROCESS_JOB,
    { imageId, force },
    {
      jobId: imageId,
      removeOnComplete: true,
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    }
  );
}

function createProcessWorker() {
  const worker = new Worker(
    QUEUES.IMAGE_PROCESS,
    async (job) => processImage(job.data.imageId, { force: job.data.force === true }),
    {
      ...config.workerOptions,
      // Image work is CPU-bound. Keep concurrency low and rate-limited so the
      // shared worker does not starve notification/payout jobs.
      concurrency: 2,
      limiter: { max: 2, duration: 1000 },
    }
  );

  worker.on('error', (error) =>
    logger.error({ error: error.message, worker: worker.name }, 'Media image worker error')
  );
  worker.on('failed', (job, error) =>
    logger.error(
      { jobId: job?.id, imageId: job?.data?.imageId, error: error.message },
      'Media image job failed'
    )
  );

  return worker;
}

/** Join photos are AVIF-encoded one at a time in the worker. */
async function enqueueJoinPhotoProcessing(imageId) {
  const queue = getQueue(QUEUES.JOIN_PHOTO_PROCESS);
  const existing = await queue.getJob(imageId);

  if (existing) {
    const state = await existing.getState();
    if (state !== 'failed') return existing;
    await existing.remove();
  }

  return queue.add(
    JOIN_PHOTO_JOB,
    { imageId },
    {
      jobId: imageId,
      removeOnComplete: true,
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    }
  );
}

function createJoinPhotoWorker() {
  const worker = new Worker(
    QUEUES.JOIN_PHOTO_PROCESS,
    async (job) => processJoinPhoto(job.data.imageId),
    {
      ...config.workerOptions,
      concurrency: 1,
      limiter: { max: 1, duration: 1000 },
    }
  );

  worker.on('error', (error) =>
    logger.error({ error: error.message, worker: worker.name }, 'Media join-photo worker error')
  );
  worker.on('failed', (job, error) =>
    logger.error(
      { jobId: job?.id, imageId: job?.data?.imageId, error: error.message },
      'Media join-photo job failed'
    )
  );

  return worker;
}

async function enqueueAvatarProcessing(imageId) {
  const queue = getQueue(QUEUES.AVATAR_PROCESS);
  const existing = await queue.getJob(imageId);

  if (existing) {
    const state = await existing.getState();
    if (state !== 'failed') return existing;
    await existing.remove();
  }

  return queue.add(
    AVATAR_JOB,
    { imageId },
    {
      jobId: imageId,
      removeOnComplete: true,
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    }
  );
}

function createAvatarWorker() {
  const worker = new Worker(QUEUES.AVATAR_PROCESS, async (job) => processAvatar(job.data.imageId), {
    ...config.workerOptions,
    concurrency: 1,
    limiter: { max: 1, duration: 1000 },
  });

  worker.on('error', (error) =>
    logger.error({ error: error.message, worker: worker.name }, 'Media avatar worker error')
  );
  worker.on('failed', (job, error) =>
    logger.error(
      { jobId: job?.id, imageId: job?.data?.imageId, error: error.message },
      'Media avatar job failed'
    )
  );

  return worker;
}

async function reconcileStuckImages({ now = new Date() } = {}) {
  const cutoff = new Date(now.getTime() - STUCK_AFTER_MS);
  const rows = await imageProcessingRepository.findProcessingOlderThan(cutoff, RECONCILE_BATCH);
  const imageIds = rows.map((row) => row.id);

  for (const imageId of imageIds) {
    await enqueueImageProcessing(imageId);
  }

  const joinRows = await imageProcessingRepository.findProcessingJoinPhotosOlderThan(
    cutoff,
    RECONCILE_BATCH
  );
  const joinImageIds = joinRows.map((row) => row.id);

  for (const imageId of joinImageIds) {
    await enqueueJoinPhotoProcessing(imageId);
  }

  const avatarRows = await imageProcessingRepository.findProcessingAvatarsOlderThan(
    cutoff,
    RECONCILE_BATCH
  );
  const avatarImageIds = avatarRows.map((row) => row.id);

  for (const imageId of avatarImageIds) {
    await enqueueAvatarProcessing(imageId);
  }

  if (imageIds.length > 0 || joinImageIds.length > 0 || avatarImageIds.length > 0) {
    logger.info(
      {
        count: imageIds.length,
        joinCount: joinImageIds.length,
        avatarCount: avatarImageIds.length,
      },
      'Re-enqueued images stuck in processing'
    );
  }

  return {
    enqueued: imageIds.length,
    joinEnqueued: joinImageIds.length,
    avatarEnqueued: avatarImageIds.length,
  };
}

function createReconcileWorker() {
  const worker = new Worker(QUEUES.IMAGE_RECONCILE, () => reconcileStuckImages(), {
    ...config.workerOptions,
    concurrency: 1,
  });

  worker.on('error', (error) =>
    logger.error({ error: error.message, worker: worker.name }, 'Media reconcile worker error')
  );
  worker.on('failed', (job, error) =>
    logger.error({ jobId: job?.id, error: error.message }, 'Media reconcile job failed')
  );

  return worker;
}

async function schedule() {
  await getQueue(QUEUES.IMAGE_RECONCILE).add(
    RECONCILE_JOB,
    {},
    {
      jobId: 'media-image-reconcile',
      repeat: { every: RECONCILE_EVERY_MS },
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
  createAvatarWorker,
  createJoinPhotoWorker,
  createProcessWorker,
  createReconcileWorker,
  enqueueAvatarProcessing,
  enqueueImageProcessing,
  enqueueJoinPhotoProcessing,
  getQueue,
  reconcileStuckImages,
  schedule,
};
