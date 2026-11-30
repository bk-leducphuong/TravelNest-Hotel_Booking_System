const { Op } = require('sequelize');

const { sequelize, notification_inbound_events: InboundEvent } = require('@platform/database');

const DEFAULT_LEASE_MS = 60000;

/**
 * Durable local handoff for domain events raised by booking/review/payment.
 * Business transactions can insert here in the same transaction, so a crash
 * between commit and in-process publication loses nothing.
 */
async function record(eventKey, eventType, payload, options = {}) {
  const [row, created] = await InboundEvent.findOrCreate({
    where: { event_key: eventKey },
    defaults: { event_type: eventType, payload },
    transaction: options.transaction,
  });
  return { event: row, created };
}

async function claimBatch({ limit = 20, workerId, leaseMs = DEFAULT_LEASE_MS } = {}) {
  return sequelize.transaction(async (transaction) => {
    const now = new Date();
    const rows = await InboundEvent.findAll({
      where: {
        processed_at: null,
        available_at: { [Op.lte]: now },
        [Op.or]: [{ lease_expires_at: null }, { lease_expires_at: { [Op.lt]: now } }],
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

    await InboundEvent.update(
      {
        lease_owner: workerId,
        lease_expires_at: leaseExpiresAt,
        attempt_count: sequelize.literal('attempt_count + 1'),
        updated_at: now,
      },
      { where: { id: { [Op.in]: ids } }, transaction }
    );

    return rows.map((row) => {
      const plain = row.toJSON();
      plain.lease_owner = workerId;
      plain.lease_expires_at = leaseExpiresAt;
      plain.attempt_count = (plain.attempt_count || 0) + 1;
      return plain;
    });
  });
}

async function complete(id, workerId) {
  const [updated] = await InboundEvent.update(
    { processed_at: new Date(), lease_owner: null, lease_expires_at: null, updated_at: new Date() },
    { where: { id, lease_owner: workerId } }
  );
  return updated > 0;
}

async function fail(row, { error, workerId, maxAttempts = 10 } = {}) {
  const attempts = Number(row.attempt_count || 1);
  const dead = attempts >= maxAttempts;
  const delay = Math.min(60 * 60 * 1000, 30000 * 2 ** Math.max(0, attempts - 1));

  const [updated] = await InboundEvent.update(
    {
      // A permanent failure is retried until maxAttempts, then parked with its
      // error visible; historical notifications are never deleted.
      available_at: new Date(Date.now() + delay),
      lease_owner: null,
      lease_expires_at: null,
      last_error: String(error?.message || error || 'unknown error').slice(0, 2000),
      ...(dead ? { processed_at: new Date() } : {}),
      updated_at: new Date(),
    },
    { where: { id: row.id, lease_owner: workerId } }
  );
  return { updated: updated > 0, dead };
}

async function countOutstanding() {
  return InboundEvent.count({ where: { processed_at: null } });
}

module.exports = { claimBatch, complete, countOutstanding, fail, record };
