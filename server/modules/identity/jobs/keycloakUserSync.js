const fs = require('fs');
const path = require('path');
const { Queue, Worker } = require('bullmq');

const config = require('@config/bullmq.config');
const logger = require('@config/logger.config');
const { getMetrics } = require('@platform/metrics');

const authRepository = require('../infrastructure/auth.repository');
const userRepository = require('../infrastructure/user.repository');
const settings = require('../application/keycloak-sync-settings');
const { runKeycloakUserSync } = require('../application/keycloak-user-sync.service');
const { normalizeEmail } = require('../domain/keycloak-sync-rules');

// Reuse the reviewed CLI helpers. They are the single implementation of the
// Keycloak admin client and the local-user migration rules.
const {
  fetchSourceUsers,
  findDuplicateEmails,
} = require('../../../scripts/keycloak/lib/source-users');
const { migrateSingleUser } = require('../../../scripts/keycloak/lib/migration-core');
const { KeycloakAdminClient } = require('../../../scripts/keycloak/lib/keycloak-admin');

const QUEUES = { SYNC: 'keycloakUserSync' };
const queues = {};

function getQueue(name = QUEUES.SYNC) {
  if (!queues[name]) {
    queues[name] = new Queue(name, {
      connection: config.connection,
      defaultJobOptions: config.defaultJobOptions,
    });
    queues[name].on('error', (error) =>
      logger.error({ queue: name, error: error.message }, 'Keycloak sync queue error')
    );
  }
  return queues[name];
}

function attachLogging(worker) {
  worker.on('error', (error) =>
    logger.error(
      { worker: 'keycloak-user-sync', error: error.message },
      'Keycloak sync worker error'
    )
  );
  worker.on('failed', (job, error) =>
    logger.error(
      { worker: 'keycloak-user-sync', jobId: job?.id, error: error.message },
      'Keycloak sync job failed'
    )
  );
  return worker;
}

function writeReport(summary) {
  const reportDir = settings.getReportDir() || path.join(__dirname, '../../../logs/keycloak-sync');
  try {
    fs.mkdirSync(reportDir, { recursive: true });
    const file = path.join(reportDir, `keycloak-user-sync-${summary.batchId || Date.now()}.json`);
    fs.writeFileSync(file, `${JSON.stringify(summary, null, 2)}\n`);
    return file;
  } catch (error) {
    logger.warn({ error: error.message }, 'Could not write Keycloak user sync report');
    return null;
  }
}

function recordMetrics(summary) {
  const metrics = getMetrics();
  metrics.keycloakSyncUnresolved.set(summary.unresolved + summary.failed);

  const repairsByAction = new Map();
  for (const repair of summary.repairs) {
    if (repair.would) continue;
    repairsByAction.set(repair.action, (repairsByAction.get(repair.action) || 0) + 1);
  }
  for (const [action, count] of repairsByAction) {
    metrics.keycloakSyncRepairs.inc({ action }, count);
  }
}

function logSummary(summary, reportPath) {
  const payload = {
    event: 'keycloak_user_sync',
    scanned: summary.scanned,
    repaired: summary.repaired,
    wouldRepair: summary.wouldRepair,
    unresolved: summary.unresolved,
    failed: summary.failed,
    dryRun: summary.dryRun,
    createUnbound: summary.createUnbound,
    durationMs: summary.durationMs,
    reportPath,
    issues: summary.issues.slice(0, 50),
  };

  if (summary.unresolved > 0 || summary.failed > 0) {
    logger.error(payload, 'Keycloak user sync drift detected');
  } else if (summary.wouldRepair > 0) {
    logger.warn(payload, 'Keycloak user sync dry run found repairable drift');
  } else {
    logger.info(payload, 'Keycloak user sync finished');
  }
}

async function processKeycloakUserSync() {
  if (!settings.isEnabled()) {
    return { skipped: true, reason: 'disabled' };
  }

  if (!settings.isConfigured()) {
    logger.error(
      { event: 'keycloak_user_sync_misconfigured' },
      'Keycloak user sync is enabled but admin credentials/config are missing'
    );
    return { skipped: true, reason: 'not_configured' };
  }

  const adminClient = new KeycloakAdminClient(settings.getKeycloakConfig());
  const duplicateEmails = new Set(
    (await findDuplicateEmails()).map((item) => normalizeEmail(item.email)).filter(Boolean)
  );

  const batchId = new Date().toISOString().replace(/[:.]/g, '-');
  const summary = await runKeycloakUserSync({
    adminClient,
    fetchUsers: (options) => fetchSourceUsers(options),
    migrateUser: (args) =>
      migrateSingleUser({
        ...args,
        bindKeycloakUserId: authRepository.bindKeycloakUserId.bind(authRepository),
        dryRun: args.dryRun ?? settings.isDryRun(),
      }),
    bindKeycloakUserId: authRepository.bindKeycloakUserId.bind(authRepository),
    updateStatus: authRepository.updateStatus.bind(authRepository),
    duplicateEmails,
    batchSize: settings.getBatchSize(),
    maxBatches: settings.getMaxBatches(),
    dryRun: settings.isDryRun(),
    createUnbound: settings.shouldCreateUnbound(),
    missingUserPolicy: settings.getMissingUserPolicy(),
    deactivateDisabled: settings.shouldDeactivateDisabled(),
    batchId,
    onProgress: (progress) =>
      logger.info(
        { event: 'keycloak_user_sync_progress', ...progress },
        'Keycloak user sync progress'
      ),
  });

  // A silent pagination/metadata gap must not look like a clean sync.
  if (!settings.isDryRun() && settings.shouldCreateUnbound()) {
    const remaining = await userRepository.countWithoutKeycloakId();
    if (remaining > 0) {
      summary.unresolved += 1;
      summary.issues.push({
        code: 'SYNC_INCOMPLETE',
        message: `${remaining} local user(s) still have no Keycloak id after sync`,
      });
    }
  }

  summary.batchId = batchId;
  const reportPath = writeReport(summary);
  recordMetrics(summary);
  logSummary(summary, reportPath);

  return summary;
}

function createWorker() {
  return attachLogging(
    new Worker(QUEUES.SYNC, processKeycloakUserSync, {
      ...config.workerOptions,
      concurrency: 1,
    })
  );
}

async function schedule() {
  if (!settings.isEnabled()) {
    logger.info('Keycloak user sync disabled (KEYCLOAK_SYNC_ENABLED)');
    return;
  }

  await getQueue().add(
    'sync-users',
    {},
    {
      jobId: 'keycloak-user-sync',
      repeat: { every: settings.getIntervalMs() },
    }
  );
  logger.info({ everyMs: settings.getIntervalMs() }, 'Keycloak user sync scheduled');
}

async function closeQueues() {
  await Promise.all(Object.values(queues).map((queue) => queue.close()));
}

module.exports = {
  QUEUES,
  closeQueues,
  createWorker,
  getQueue,
  processKeycloakUserSync,
  schedule,
};
