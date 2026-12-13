const logger = require('@platform/logging');
const bookingModule = require('@modules/booking');
const sequelize = require('@platform/database/connection');
const notificationModule = require('@modules/notification');
const transactionRepository = require('../../repositories/transaction.repository');
const paymentRepository = require('../../repositories/payment.repository');

const { fromMinorUnits } = require('../../rules/money');
const { publishBookingUpdated } = require('../booking-updates');

/**
 * Handle a `payment_intent.payment_failed` webhook. Idempotent.
 */
async function handlePaymentFailed(context) {
  const {
    paymentIntentId,
    transactionId,
    bookingCode,
    buyerId,
    hotelId,
    currency,
    failureCode,
    failureMessage,
  } = context;
  const amount = fromMinorUnits(context.amount, currency);

  logger.info('Processing payment failed', { paymentIntentId });

  let bookingId = context.bookingId || null;
  let bookingStatus = 'pending_payment';

  const result = await sequelize.transaction(async (transaction) => {
    const options = { transaction, lock: transaction.LOCK.UPDATE };
    let existing = transactionId
      ? await transactionRepository.findById(transactionId, options)
      : null;

    if (!existing) {
      existing = await transactionRepository.findByPaymentIntentId(paymentIntentId, options);
    }

    if (existing && ['completed', 'partially_refunded', 'refunded'].includes(existing.status)) {
      return { success: true, alreadyProcessed: true };
    }

    if (existing && existing.status === 'failed') {
      logger.info('Payment failure already recorded (idempotent)', { paymentIntentId });
      return { success: true, alreadyProcessed: true };
    }

    if (!existing) {
      const failedTransaction = await transactionRepository.create(
        {
          buyer_id: buyerId,
          hotel_id: hotelId,
          amount,
          currency: currency.toUpperCase(),
          status: 'failed',
          transactionType: 'payment',
          paymentIntentId,
        },
        { transaction }
      );

      await paymentRepository.create(
        {
          transaction_id: failedTransaction.id,
          amount,
          currency: currency.toUpperCase(),
          payment_method: context.paymentMethod || 'unknown',
          payment_status: 'failed',
          failure_code: failureCode,
          failure_message: failureMessage,
          paid_at: new Date(),
        },
        { transaction }
      );
    } else {
      await transactionRepository.update(
        existing.id,
        {
          status: 'failed',
          failureCode,
          failureMessage,
        },
        { transaction }
      );
    }

    if (bookingCode) {
      // A declined card is a payment-attempt failure, not a terminal booking
      // failure: the guest can retry until the payment window closes. Only
      // legacy/non-pending bookings keep the old terminal status.
      const bookings = await bookingModule.getBookingsByCode(bookingCode, options);
      bookingId = bookingId || bookings[0]?.id || null;
      const stillPayable = bookings.some((booking) => booking.status === 'pending_payment');
      if (!stillPayable && bookings.some((booking) => booking.status === 'pending')) {
        bookingStatus = 'payment_failed';
        await bookingModule.updateBookingsByCode(
          bookingCode,
          {
            status: 'payment_failed',
          },
          { transaction }
        );
      }
    }

    await notificationModule.recordDomainEvent(
      `payment-failed-${paymentIntentId || bookingCode}`,
      'payment.failed',
      {
        paymentIntentId,
        bookingId: context.bookingId,
        bookingCode,
        buyerId,
        reason: failureMessage || failureCode,
      },
      { transaction }
    );

    logger.info('Payment failed processed successfully', { paymentIntentId });

    return { success: true };
  });

  if (!result.alreadyProcessed) {
    await publishBookingUpdated({
      bookingId,
      buyerId,
      bookingCode: bookingCode || null,
      status: bookingStatus,
      paymentStatus: 'failed',
      eventId: `booking-updated-payment-failed-${paymentIntentId || bookingCode}`,
    });
  }

  return result;
}

module.exports = { handlePaymentFailed };
