const { RoomInventory } = require('@platform/database');
const sequelize = require('@config/database.config');
const { Op } = require('sequelize');
const logger = require('@config/logger.config');

const { toDateOnly, enumerateDateObjects } = require('./dates');

/**
 * `held_rooms` is the temporary allocation a checkout holds. It must never take
 * the sum above `total_rooms`, and it must never go negative.
 *
 * A read-then-write check is not enough: two concurrent holds both read the same
 * available count and both increment. The guard therefore lives in the UPDATE's
 * WHERE clause, so the database decides the winner atomically. Callers pass the
 * surrounding transaction, so a failure on any date rolls back the whole hold.
 */

function normalizeQuantity(quantity) {
  const value = Number(quantity ?? 1);
  if (!Number.isInteger(value) || value < 1) {
    const error = new Error(`invalid inventory quantity: ${quantity}`);
    error.code = 'INVALID_INVENTORY_QUANTITY';
    throw error;
  }
  return value;
}

async function incrementHeld(roomId, date, quantity, options = {}) {
  const amount = normalizeQuantity(quantity);

  try {
    const [affected] = await RoomInventory.update(
      { held_rooms: sequelize.literal(`held_rooms + ${amount}`) },
      {
        where: {
          room_id: roomId,
          date: toDateOnly(date),
          status: 'open',
          [Op.and]: sequelize.literal(
            `total_rooms - booked_rooms - held_rooms >= ${amount}`
          ),
        },
        ...options,
      }
    );

    if (affected !== 1) {
      const error = new Error(
        `not enough rooms available to hold ${amount} on ${toDateOnly(date)}`
      );
      error.code = 'INVENTORY_NOT_AVAILABLE';
      throw error;
    }

    return affected;
  } catch (error) {
    logger.error('Error incrementing held count:', error);
    throw error;
  }
}

async function decrementHeld(roomId, date, quantity, options = {}) {
  const amount = normalizeQuantity(quantity);

  try {
    const [affected] = await RoomInventory.update(
      { held_rooms: sequelize.literal(`held_rooms - ${amount}`) },
      {
        where: {
          room_id: roomId,
          date: toDateOnly(date),
          [Op.and]: sequelize.literal(`held_rooms >= ${amount}`),
        },
        ...options,
      }
    );

    if (affected !== 1) {
      const error = new Error(
        `cannot release ${amount} held room(s) on ${toDateOnly(date)}: none are held`
      );
      error.code = 'INVENTORY_UNDERFLOW';
      throw error;
    }

    return affected;
  } catch (error) {
    logger.error('Error decrementing held count:', error);
    throw error;
  }
}

async function batchIncrementHeld(holdings, startDate, endDate, options = {}) {
  const transaction = options.transaction || (await sequelize.transaction());
  const shouldCommit = !options.transaction;

  try {
    const dates = enumerateDateObjects(startDate, endDate);
    // Stable room order: concurrent holds for the same rooms queue on the same
    // row instead of deadlocking on a different order.
    const ordered = [...holdings].sort((a, b) => String(a.roomId).localeCompare(String(b.roomId)));

    for (const holding of ordered) {
      for (const date of dates) {
        await incrementHeld(holding.roomId, date, holding.quantity, { transaction });
      }
    }

    if (shouldCommit) {
      await transaction.commit();
    }
  } catch (error) {
    if (shouldCommit) {
      await transaction.rollback();
    }
    logger.error('Error batch incrementing held:', error);
    throw error;
  }
}

async function batchDecrementHeld(holdings, startDate, endDate, options = {}) {
  const transaction = options.transaction || (await sequelize.transaction());
  const shouldCommit = !options.transaction;

  try {
    const dates = enumerateDateObjects(startDate, endDate);
    const ordered = [...holdings].sort((a, b) => String(a.roomId).localeCompare(String(b.roomId)));

    for (const holding of ordered) {
      for (const date of dates) {
        await decrementHeld(holding.roomId, date, holding.quantity, { transaction });
      }
    }

    if (shouldCommit) {
      await transaction.commit();
    }
  } catch (error) {
    if (shouldCommit) {
      await transaction.rollback();
    }
    logger.error('Error batch decrementing held:', error);
    throw error;
  }
}

module.exports = { incrementHeld, decrementHeld, batchIncrementHeld, batchDecrementHeld };
