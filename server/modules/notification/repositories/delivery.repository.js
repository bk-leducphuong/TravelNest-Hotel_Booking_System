const { Op } = require('sequelize');

const { sequelize, notification_deliveries: Delivery } = require('@platform/database');

const DEFAULT_LEASE_MS = Number(process.env.NOTIFICATION_DELIVERY_LEASE_MS || 60000);
const DEFAULT_MAX_ATTEMPTS = Number(process.env.NOTIFICATION_DELIVERY_MAX_ATTEMPTS || 8);
const BASE_RETRY_MS = Number(process.env.NOTIFICATION_DELIVERY_RETRY_BASE_MS || 30000);
const MAX_RETRY_MS = Number(process.env.NOTIFICATION_DELIVERY_RETRY_MAX_MS || 60 * 60 * 1000);

function backoffDelay(attempt, random = Math.random) {
  const exponential = Math.min(MAX_RETRY_MS, BASE_RETRY_MS * 2 ** Math.max(0, attempt - 1));
  const jitter = 0.5 + random() * 0.5;
  return Math.round(exponential * jitter);
}

/** Insert delivery intents, ignoring keys that already exist. */
async function createMany(rows, options = {}) {
  if (!rows.length) return [];
  return Delivery.bulkCreate(rows, {
    ignoreDuplicates: true,
    transaction: options.transaction,
  });
}

/**
 * Claim due rows with an expiring lease. Uses `FOR UPDATE SKIP LOCKED` so
 * multiple workers never process the same row and a crashed worker's lease can
 * be recovered after `lease_expires_at`.
 */
async function claimBatch({ limit = 20, workerId, leaseMs = DEFAULT_LEASE_MS } = {}) {
  return sequelize.transaction(async (transaction) => {
    const now = new Date();
    const rows = await Delivery.findAll({
      where: {
        available_at: { [Op.lte]: now },
        [Op.or]: [
          { status: { [Op.in]: ['pending', 'retry'] } },
          { status: 'processing', lease_expires_at: { [Op.lt]: now } },
        ],
      },
      order: [['available_at', 'ASC']],
      limit,
      transaction,
      lock: transaction.LOCK.UPDATE,
      skipLocked: true,
    });

    if (!rows.length) return [];

    const ids = rows.map((row) => row.id);
    const leaseExpiresAt = new Date(now.getTime() + leaseMs);

    await Delivery.update(
      {
        status: 'processing',
        lease_owner: workerId,
        lease_expires_at: leaseExpiresAt,
        attempt_count: sequelize.literal('attempt_count + 1'),
        updated_at: now,
      },
      { where: { id: { [Op.in]: ids } }, transaction }
    );

    return rows.map((row) => {
      const plain = row.toJSON();
      plain.status = 'processing';
      plain.lease_owner = workerId;
      plain.lease_expires_at = leaseExpiresAt;
      plain.attempt_count = (plain.attempt_count || 0) + 1;
      return plain;
    });
  });
}

/** Complete a claimed row. A lost lease means somebody else owns it now. */
async function complete(id, { workerId, acceptedAt = new Date() } = {}) {
  const [updated] = await Delivery.update(
    {
      status: 'completed',
      accepted_at: acceptedAt,
      lease_owner: null,
      lease_expires_at: null,
      last_error: null,
      updated_at: new Date(),
    },
    {
      where: {
        id,
        status: 'processing',
        ...(workerId ? { lease_owner: workerId } : {}),
      },
    }
  );
  return updated > 0;
}

/**
 * Record a failed attempt. Retries use exponential backoff plus jitter; after
 * `maxAttempts` the row becomes dead and stays inspectable for replay.
 */
async function fail(
  row,
  { error, workerId, maxAttempts = DEFAULT_MAX_ATTEMPTS, random = Math.random } = {}
) {
  const attempts = Number(row.attempt_count || 1);
  const dead = attempts >= maxAttempts;
  const availableAt = dead ? new Date() : new Date(Date.now() + backoffDelay(attempts, random));

  const [updated] = await Delivery.update(
    {
      status: dead ? 'dead' : 'retry',
      available_at: availableAt,
      lease_owner: null,
      lease_expires_at: null,
      last_error: sanitizeError(error),
      updated_at: new Date(),
    },
    {
      where: {
        id: row.id,
        status: 'processing',
        ...(workerId ? { lease_owner: workerId } : {}),
      },
    }
  );

  return { updated: updated > 0, dead, availableAt };
}

async function markDead(id, { error, workerId } = {}) {
  const [updated] = await Delivery.update(
    {
      status: 'dead',
      lease_owner: null,
      lease_expires_at: null,
      last_error: sanitizeError(error),
      updated_at: new Date(),
    },
    {
      where: {
        id,
        status: 'processing',
        ...(workerId ? { lease_owner: workerId } : {}),
      },
    }
  );
  return updated > 0;
}

async function cancelForNotification(notificationId, options = {}) {
  return Delivery.update(
    { status: 'cancelled', updated_at: new Date() },
    {
      where: {
        notification_id: notificationId,
        status: { [Op.in]: ['pending', 'retry', 'processing'] },
      },
      transaction: options.transaction,
    }
  );
}

async function countOutstanding() {
  return Delivery.count({
    where: { status: { [Op.in]: ['pending', 'retry', 'processing'] } },
  });
}

async function oldestOutstanding() {
  const row = await Delivery.findOne({
    where: { status: { [Op.in]: ['pending', 'retry', 'processing'] } },
    order: [['created_at', 'ASC']],
    attributes: ['created_at'],
  });
  if (!row) return null;
  return new Date() - new Date(row.created_at);
}

/**
 * Operational replay. Completed deliveries are always excluded so a replay can
 * never resend a successful message. Content is the rendered snapshot stored on
 * the row, not a re-render with a newer template.
 */
async function replay(
  { statuses = ['dead'], channel, templateKey, since, until, limit = 1000 } = {},
  { dryRun = true } = {}
) {
  const where = {
    status: { [Op.in]: statuses.filter((status) => status !== 'completed') },
  };
  if (channel) where.channel = channel;
  if (templateKey) where.template_key = templateKey;
  if (since || until) {
    where.created_at = {};
    if (since) where.created_at[Op.gte] = new Date(since);
    if (until) where.created_at[Op.lte] = new Date(until);
  }

  if (dryRun) {
    return { count: await Delivery.count({ where }) };
  }

  const [updated] = await Delivery.update(
    {
      status: 'pending',
      available_at: new Date(),
      lease_owner: null,
      lease_expires_at: null,
      attempt_count: 0,
      last_error: null,
      updated_at: new Date(),
    },
    { where, limit }
  );

  return { count: updated };
}

function sanitizeError(error) {
  if (!error) return null;
  const message = typeof error === 'string' ? error : error.message;
  return String(message || 'unknown error').slice(0, 2000);
}

module.exports = {
  BASE_RETRY_MS,
  DEFAULT_LEASE_MS,
  DEFAULT_MAX_ATTEMPTS,
  MAX_RETRY_MS,
  backoffDelay,
  cancelForNotification,
  claimBatch,
  complete,
  countOutstanding,
  createMany,
  fail,
  markDead,
  oldestOutstanding,
  replay,
  sanitizeError,
};
