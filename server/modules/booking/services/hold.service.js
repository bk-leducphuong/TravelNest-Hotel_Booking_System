const inventoryModule = require('@modules/inventory');
const sequelize = require('@platform/database/connection');
const { Transaction } = require('sequelize');
const logger = require('@platform/logging');
const ApiError = require('@shared/ApiError');
const holdRepository = require('../repositories/hold.repository');
const pricingService = require('./pricing.service');

/** Default hold duration in minutes (e.g. time to complete payment) */
const HOLD_DURATION_MINUTES = 15;

function publishHoldAvailability(transaction, hold, rooms, reason) {
  return inventoryModule.publishAvailabilityChangedAfterCommit(transaction, {
    hotelId: hold.hotel_id || hold.hotelId,
    roomIds: (rooms || []).map((room) => room.room_id || room.roomId),
    dates: [hold.check_in_date || hold.checkInDate, hold.check_out_date || hold.checkOutDate],
    reason,
  });
}

/**
 * Hold Service
 * Creates temporary room holds during checkout; releases on cancel or expiry
 */
class HoldService {
  /**
   * Create a hold for the given rooms and dates
   * @param {Object} data
   * @param {string} data.userId - User UUID
   * @param {string} data.hotelId - Hotel UUID
   * @param {string} data.checkInDate - YYYY-MM-DD
   * @param {string} data.checkOutDate - YYYY-MM-DD
   * @param {number} data.numberOfGuests
   * @param {Array<{roomId: string, quantity: number}>} data.rooms
   * @param {string} [data.currency] - Default USD
   * @returns {Promise<Object>} { holdId, expiresAt, status, ... }
   */
  async createHold(data) {
    const { userId, hotelId, checkInDate, checkOutDate, numberOfGuests, rooms } = data;

    if (!rooms || !Array.isArray(rooms) || rooms.length === 0) {
      throw new ApiError(
        400,
        'INVALID_ROOMS',
        'rooms must be a non-empty array of { roomId, quantity }'
      );
    }

    const startDate = typeof checkInDate === 'string' ? new Date(checkInDate) : checkInDate;
    const endDate = typeof checkOutDate === 'string' ? new Date(checkOutDate) : checkOutDate;
    if (startDate >= endDate) {
      throw new ApiError(400, 'INVALID_DATE_RANGE', 'checkOutDate must be after checkInDate');
    }

    // const existing = await redisClient.get(`user_holds:${userId}`);
    // if (existing)
    //   throw new ApiError(
    //     409,
    //     'ACTIVE_HOLD_EXISTS',
    //     'You already have an active hold'
    //   );

    // Check room availability (total_rooms - booked_rooms - held_rooms >= quantity)
    const available = await inventoryModule.checkAvailabilityForHold({
      rooms,
      checkInDate,
      checkOutDate,
    });
    if (!available) {
      throw new ApiError(
        409,
        'ROOMS_NOT_AVAILABLE',
        'Selected rooms are not available for the given dates'
      );
    }

    const quote = await pricingService.quote({
      hotelId,
      rooms,
      checkInDate,
      checkOutDate,
    });
    const expiresAt = new Date(Date.now() + HOLD_DURATION_MINUTES * 60 * 1000);

    const transaction = await sequelize.transaction();
    try {
      const { hold, holdRooms } = await holdRepository.create(
        {
          userId,
          hotelId,
          checkInDate:
            typeof checkInDate === 'string' ? checkInDate : checkInDate.toISOString().split('T')[0],
          checkOutDate:
            typeof checkOutDate === 'string'
              ? checkOutDate
              : checkOutDate.toISOString().split('T')[0],
          numberOfGuests: numberOfGuests ?? 1,
          totalPrice: quote.totalPrice,
          subtotal: quote.subtotal,
          taxAmount: quote.taxAmount,
          serviceFeeAmount: quote.serviceFeeAmount,
          platformCommissionAmount: quote.platformCommissionAmount,
          discountAmount: quote.discountAmount,
          pricingFingerprint: quote.priceFingerprint,
          currency: quote.currency,
          priceBreakdown: quote,
          cancellationPolicySnapshot: quote.cancellationPolicy,
          expiresAt,
          rooms: rooms.map((r) => ({
            roomId: r.roomId,
            quantity: r.quantity ?? 1,
          })),
        },
        { transaction }
      );

      await inventoryModule.holdRooms(
        {
          rooms: holdRooms.map((hr) => ({
            roomId: hr.room_id,
            quantity: hr.quantity,
          })),
          checkInDate: hold.check_in_date,
          checkOutDate: hold.check_out_date,
        },
        { transaction }
      );

      publishHoldAvailability(transaction, hold, holdRooms, 'hold_created');

      await transaction.commit();

      // await redisClient.set(`user_holds:${userId}`, hold.id, 'EX', 900);
      // await scheduleExpireHold(hold);

      logger.info('Hold created', {
        holdId: hold.id,
        userId,
        hotelId,
        expiresAt: hold.expires_at,
      });

      return {
        holdId: hold.id,
        checkInDate: hold.check_in_date,
        checkOutDate: hold.check_out_date,
        numberOfGuests: hold.number_of_guests,
        quantity: hold.quantity,
        subtotal: quote.subtotal,
        discountAmount: quote.discountAmount,
        discountedSubtotal: quote.discountedSubtotal,
        taxAmount: quote.taxAmount,
        serviceFeeAmount: quote.serviceFeeAmount,
        platformCommissionAmount: quote.platformCommissionAmount,
        totalPrice: parseFloat(hold.total_price),
        currency: hold.currency,
        priceBreakdown: quote,
        priceFingerprint: quote.priceFingerprint,
        promotion: quote.promotion,
        codeOutcome: quote.codeOutcome,
        cancellationPolicy: quote.cancellationPolicy,
        paymentPolicy: quote.paymentPolicy,
        paymentDueAt:
          quote.paymentPolicy?.mode === 'pay_at_property' ? quote.paymentPolicy.checkInAt : null,
        status: hold.status,
        expiresAt: hold.expires_at,
        rooms: holdRooms.map((hr) => ({
          roomId: hr.room_id,
          quantity: hr.quantity,
        })),
      };
    } catch (error) {
      await transaction.rollback();
      if (error instanceof ApiError) throw error;
      logger.error('Create hold failed:', error);
      throw new ApiError(500, 'CREATE_HOLD_FAILED', 'Failed to create hold', {
        originalError: error.message,
      });
    }
  }

  /**
   * Get hold by ID; ensure user owns it if userId provided
   */
  async getHold(holdId, userId = null) {
    // await getHoldFromCache(holdId);
    const hold = await holdRepository.findByIdWithRooms(holdId);
    if (!hold) {
      throw new ApiError(404, 'HOLD_NOT_FOUND', 'Hold not found');
    }
    if (userId && hold.user_id !== userId) {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to view this hold');
    }
    const h = hold.toJSON ? hold.toJSON() : hold;
    return {
      ...h,
      totalPrice: parseFloat(h.total_price),
      isExpired: new Date(h.expires_at) <= new Date() || h.status !== 'active',
    };
  }

  /**
   * Get active holds for a user
   */
  async getActiveHoldsByUser(userId) {
    const holds = await holdRepository.findActiveByUserId(userId);
    return holds.map((hold) => {
      const h = hold.toJSON ? hold.toJSON() : hold;
      return {
        ...h,
        totalPrice: parseFloat(h.total_price),
        expiresAt: h.expires_at,
      };
    });
  }

  /**
   * Release a hold (user cancels checkout, hold expired, or converted to booking).
   * Decrements held_rooms and updates hold status.
   * @param {string} holdId - Hold ID
   * @param {string} userId - User ID (must own the hold)
   * @param {string} reason - 'released' | 'expired' | 'completed'
   * @param {Object} [options] - Optional. If options.transaction is provided, runs inside that transaction (caller commits); otherwise starts its own transaction.
   */
  async releaseHold(holdId, userId, reason = 'released', options = {}) {
    const statusByReason = {
      expired: 'expired',
      released: 'released',
      completed: 'completed',
    };
    const newStatus = statusByReason[reason] || 'released';

    const useExternalTransaction = !!options.transaction;
    const transaction = options.transaction || (await sequelize.transaction());

    try {
      // Lock the hold before reading its status: two concurrent releases must
      // not both see `active` and decrement inventory twice.
      const hold = await holdRepository.findByIdWithRooms(holdId, {
        transaction,
        lock: transaction.LOCK?.UPDATE,
      });
      if (!hold) {
        throw new ApiError(404, 'HOLD_NOT_FOUND', 'Hold not found');
      }
      if (hold.user_id !== userId) {
        throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to release this hold');
      }
      if (hold.status !== 'active') {
        throw new ApiError(400, 'HOLD_NOT_ACTIVE', `Hold is already ${hold.status}`);
      }

      await inventoryModule.releaseHoldRooms(
        {
          rooms: (hold.holdRooms || []).map((hr) => ({
            roomId: hr.room_id,
            quantity: hr.quantity,
          })),
          checkInDate: hold.check_in_date,
          checkOutDate: hold.check_out_date,
        },
        { transaction }
      );

      publishHoldAvailability(transaction, hold, hold.holdRooms, 'hold_released');

      await holdRepository.updateStatus(
        holdId,
        {
          status: newStatus,
          released_at: new Date(),
        },
        { transaction }
      );

      if (!useExternalTransaction) {
        await transaction.commit();
      }

      logger.info('Hold released', { holdId, userId, reason });
      return { holdId, status: newStatus };
    } catch (error) {
      if (!useExternalTransaction) {
        await transaction.rollback();
      }
      if (error instanceof ApiError) throw error;
      logger.error('Release hold failed:', error);
      throw new ApiError(500, 'RELEASE_HOLD_FAILED', 'Failed to release hold', {
        originalError: error.message,
      });
    }
  }

  /**
   * Release expired holds (to be called by a cron job or BullMQ worker)
   * Finds holds with status=active and expires_at <= now, releases them
   */
  async expireHoldIfDue(holdId) {
    const transaction = await sequelize.transaction();

    try {
      const hold = await holdRepository.findByIdWithRooms(holdId, {
        transaction,
        lock: Transaction.LOCK.UPDATE,
      });

      if (!hold || hold.status !== 'active' || new Date(hold.expires_at) > new Date()) {
        await transaction.rollback();
        return null;
      }

      await inventoryModule.releaseHoldRooms(
        {
          rooms: (hold.holdRooms || []).map((hr) => ({
            roomId: hr.room_id,
            quantity: hr.quantity,
          })),
          checkInDate: hold.check_in_date,
          checkOutDate: hold.check_out_date,
        },
        { transaction }
      );

      publishHoldAvailability(transaction, hold, hold.holdRooms, 'hold_expired');

      const expiredAt = new Date();

      await holdRepository.updateStatus(
        holdId,
        {
          status: 'expired',
          released_at: expiredAt,
        },
        { transaction }
      );

      await transaction.commit();

      logger.info('Hold expired', {
        holdId: hold.id,
        userId: hold.user_id,
      });

      return {
        holdId: hold.id,
        userId: hold.user_id,
        hotelId: hold.hotel_id,
        checkInDate: hold.check_in_date,
        checkOutDate: hold.check_out_date,
        expiredAt,
      };
    } catch (error) {
      if (!transaction.finished) {
        await transaction.rollback();
      }
      logger.error('Expire hold failed:', {
        holdId,
        error: error.message,
      });
      throw error;
    }
  }

  async releaseExpiredHolds(options = {}) {
    const expired = await holdRepository.findExpiredActive({
      limit: options.limit || 100,
      order: [['expires_at', 'ASC']],
    });
    let released = 0;
    const expiredHolds = [];

    for (const hold of expired) {
      try {
        const expiredHold = await this.expireHoldIfDue(hold.id);

        if (expiredHold) {
          expiredHolds.push(expiredHold);
          released++;
        }
      } catch (err) {
        logger.error('Failed to release expired hold', {
          holdId: hold.id,
          error: err.message,
        });
      }
    }
    return { processed: expired.length, released, expiredHolds };
  }
}

module.exports = new HoldService();
