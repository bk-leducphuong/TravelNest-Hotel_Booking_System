const sequelize = require('@config/database.config');
const logger = require('@config/logger.config');
const notificationModule = require('@modules/notification');
const paymentModule = require('@modules/payment');
const ApiError = require('@utils/ApiError');

const { settleTransfer } = require('./settleTransfer');
const settings = require('./payout-settings');

const payoutRepository = require('../infrastructure/payout.repository');
const { getStripe, isStripeConfigured } = require('../infrastructure/stripe-client');
const { PAYOUT_STATUS, isProcessable } = require('../domain/payout-rules');

/**
 * Provider rejections that are safe to retry. The request created no transfer,
 * so a later attempt uses a fresh idempotency key (see `transferIdempotencyKey`)
 * instead of replaying Stripe's cached rejection.
 */
const RETRYABLE_TRANSFER_ERROR_CODES = new Set([
  'balance_insufficient',
  'insufficient_funds',
  'rate_limit',
  'lock_timeout',
]);

const TRANSFER_OUTCOME = {
  RETRYABLE: 'retryable',
  PERMANENT: 'permanent',
  UNKNOWN: 'unknown',
};

/**
 * Stripe transfer lifecycle for payouts: claim, execute, resume, settle and
 * failure classification. Kept separate from payout generation so neither
 * concern grows into a god file.
 */
class PayoutTransferService {
  async processStripeTransfer(payoutId, options = {}) {
    const { payout, providerAccountId } = await this.claimPayoutForTransfer(payoutId, options);
    return await this.executeTransfer(payout, providerAccountId);
  }

  /**
   * Atomically move a processable payout to `processing` after re-checking the
   * hotel balance. The row lock and status check make double processing
   * impossible even when two workers pick up the same payout.
   *
   * `retry_scheduled` payouts are only claimable once `next_retry_at` has
   * elapsed, unless an admin explicitly forces a retry.
   */
  async claimPayoutForTransfer(payoutId, { force = false } = {}) {
    const payout = await payoutRepository.findById(payoutId);

    if (!payout) {
      throw new ApiError(404, 'PAYOUT_NOT_FOUND', 'Payout not found');
    }

    if (!isProcessable(payout.status)) {
      throw new ApiError(
        409,
        'PAYOUT_NOT_PROCESSABLE',
        `Only pending or retry_scheduled payouts can be processed (current status: ${payout.status})`
      );
    }

    if (!force && !this.isRetryDue(payout)) {
      throw new ApiError(
        409,
        'PAYOUT_RETRY_NOT_DUE',
        `Payout retry is not due until ${new Date(payout.next_retry_at).toISOString()}`
      );
    }

    const providerAccountId = payout.connected_payment_account?.provider_account_id;
    if (!providerAccountId) {
      throw new ApiError(
        409,
        'PAYOUT_ACCOUNT_NOT_READY',
        'Payout connected account is missing provider account ID'
      );
    }

    if (!isStripeConfigured()) {
      throw new ApiError(
        503,
        'STRIPE_NOT_CONFIGURED',
        'Stripe is not configured. Payout operations are unavailable.'
      );
    }

    await sequelize.transaction(async (transaction) => {
      const options = { transaction };
      await paymentModule.lockHotelBalance(payout.hotel_id, payout.currency, options);
      const current = await payoutRepository.findForClaim(payout.id, {
        ...options,
        lock: transaction.LOCK.UPDATE,
      });
      if (!current || !isProcessable(current.status)) {
        throw new ApiError(409, 'PAYOUT_ALREADY_CLAIMED', 'Payout already claimed');
      }
      if (!force && !this.isRetryDue(current)) {
        throw new ApiError(
          409,
          'PAYOUT_RETRY_NOT_DUE',
          `Payout retry is not due until ${new Date(current.next_retry_at).toISOString()}`
        );
      }
      const available = await paymentModule.availableHotelBalance(
        payout.hotel_id,
        payout.currency,
        options
      );
      const reserved = await payoutRepository.sumReserved(
        payout.hotel_id,
        payout.currency,
        payout.id,
        options
      );
      if (Number(payout.amount) > available - reserved + 0.001) {
        throw new ApiError(
          409,
          'PAYOUT_BALANCE_RESERVED',
          'Refund obligations or owner debt must be settled before this payout'
        );
      }
      const now = new Date();
      await payoutRepository.update(
        payout.id,
        {
          status: PAYOUT_STATUS.PROCESSING,
          attemptCount: Number(current.attempt_count || 0) + 1,
          firstAttemptAt: current.first_attempt_at || now,
          nextRetryAt: null,
          // A fresh attempt invalidates the previous failure reason; set it
          // again if this attempt fails.
          failureCode: null,
          failureMessage: null,
        },
        options
      );
    });

    return {
      payout: await payoutRepository.findById(payout.id),
      providerAccountId,
    };
  }

  isRetryDue(payout, now = new Date()) {
    if (payout.status !== PAYOUT_STATUS.RETRY_SCHEDULED) return true;
    if (!payout.next_retry_at) return true;
    return new Date(payout.next_retry_at).getTime() <= now.getTime();
  }

  /**
   * Re-drive a payout stuck in `processing` because the transfer response was
   * lost. The original idempotency key is reused, so Stripe either returns the
   * existing transfer or creates it exactly once.
   */
  async resumeStripeTransfer(payoutId) {
    const payout = await payoutRepository.findById(payoutId);

    if (!payout) {
      throw new ApiError(404, 'PAYOUT_NOT_FOUND', 'Payout not found');
    }

    if (payout.status === 'paid') {
      return payout;
    }

    if (payout.status !== 'processing') {
      throw new ApiError(
        409,
        'PAYOUT_NOT_PROCESSABLE',
        `Only processing payouts can be resumed (current status: ${payout.status})`
      );
    }

    if (!isStripeConfigured()) {
      throw new ApiError(
        503,
        'STRIPE_NOT_CONFIGURED',
        'Stripe is not configured. Payout operations are unavailable.'
      );
    }

    const providerAccountId = payout.connected_payment_account?.provider_account_id;
    if (!providerAccountId) {
      throw new ApiError(
        409,
        'PAYOUT_ACCOUNT_NOT_READY',
        'Payout connected account is missing provider account ID'
      );
    }

    if (payout.provider_transfer_id) {
      const stripe = getStripe();
      let transfer;
      try {
        transfer = await stripe.transfers.retrieve(payout.provider_transfer_id);
      } catch (error) {
        if (error.statusCode === 404) {
          await payoutRepository.update(payout.id, {
            status: 'failed',
            failureCode: 'provider_transfer_missing',
            failureMessage: error.message,
          });
          throw new ApiError(
            502,
            'PAYOUT_FAILED',
            'Provider transfer could not be found; manual reconciliation required'
          );
        }
        throw error;
      }

      if (transfer.reversed) {
        await payoutRepository.update(payout.id, {
          status: 'failed',
          failureCode: 'transfer_reversed',
          failureMessage: 'Provider reversed the transfer',
        });
        throw new ApiError(502, 'PAYOUT_FAILED', 'Provider reversed the transfer');
      }

      try {
        await settleTransfer(payout, transfer);
      } catch (error) {
        // The transfer exists but our ledger write did not commit. Keep the
        // payout reserved/processing so recovery can retry the posting without
        // risking a second transfer.
        await payoutRepository.update(payout.id, {
          status: 'processing',
          failureCode: 'transfer_reconciliation_failed',
          failureMessage: error.message,
        });
        throw new ApiError(502, 'PAYOUT_SETTLEMENT_FAILED', error.message);
      }
      return await payoutRepository.findById(payout.id);
    }

    return await this.executeTransfer(payout, providerAccountId, { notify: false });
  }

  async executeTransfer(payout, providerAccountId, { notify = true } = {}) {
    const stripe = getStripe();
    let transfer;

    try {
      transfer = await stripe.transfers.create(
        {
          amount: this.toMinorUnits(payout.amount),
          currency: payout.currency.toLowerCase(),
          destination: providerAccountId,
          metadata: {
            payout_id: payout.id,
            hotel_id: payout.hotel_id,
            owner_id: payout.owner_id,
            transaction_id: payout.transaction_id || '',
          },
        },
        {
          idempotencyKey: this.transferIdempotencyKey(payout),
          timeout: 30000,
          maxNetworkRetries: 0,
        }
      );
    } catch (error) {
      return await this.failTransfer(payout, error, { notify });
    }

    try {
      await settleTransfer(payout, transfer);
    } catch (error) {
      logger.error(
        { payoutId: payout.id, error: error.message },
        'Payout transfer settlement failed'
      );
      // Keep the row claimed and reserved; recovery retries the ledger posting
      // with the same transfer idempotency key instead of paying again.
      await payoutRepository.update(payout.id, {
        status: 'processing',
        failureCode: 'ledger_settlement_failed',
        failureMessage: error.message,
      });
      throw new ApiError(502, 'PAYOUT_SETTLEMENT_FAILED', error.message);
    }

    if (notify) {
      await this.notify(payout, 'completed');
    }

    return await payoutRepository.findById(payout.id);
  }

  async failTransfer(payout, error, { notify = true } = {}) {
    // The webhook may have settled the payout while the API call was timing
    // out. Never regress a state written by the reconciliation path.
    const current = await payoutRepository.findById(payout.id);
    if (current && ['paid', 'cancelled'].includes(current.status)) {
      logger.warn(
        { payoutId: payout.id, status: current.status, error: error.message },
        'Transfer failed after payout was already settled by reconciliation'
      );
      return current;
    }
    if (current && current.status !== PAYOUT_STATUS.PROCESSING) {
      logger.warn(
        { payoutId: payout.id, status: current.status, error: error.message },
        'Ignoring transfer failure for a payout that is no longer processing'
      );
      return current;
    }

    const outcome = this.classifyTransferError(error);
    const failureCode = error.code || error.type || 'stripe_transfer_outcome_unknown';
    const failureMessage = error.message || 'Payout transfer failed';
    const attemptCount = Number(current?.attempt_count ?? payout.attempt_count ?? 1);

    logger.error(
      { payoutId: payout.id, outcome, attemptCount, failureCode, error: failureMessage },
      'Stripe transfer failed for payout'
    );

    if (outcome === TRANSFER_OUTCOME.RETRYABLE) {
      return await this.scheduleRetry(payout, {
        failureCode,
        failureMessage,
        attemptCount,
        notify,
      });
    }

    if (outcome === TRANSFER_OUTCOME.PERMANENT) {
      await payoutRepository.update(payout.id, {
        status: PAYOUT_STATUS.FAILED,
        failureCode,
        failureMessage,
        nextRetryAt: null,
      });

      if (notify) {
        await this.notify(payout, 'failed', failureMessage);
      }

      throw new ApiError(502, 'PAYOUT_FAILED', failureMessage);
    }

    // Unknown outcome: the transfer may exist. Keep the payout claimed and let
    // the recovery job/webhook reconcile it without creating a duplicate.
    await payoutRepository.update(payout.id, {
      status: PAYOUT_STATUS.PROCESSING,
      failureCode,
      failureMessage,
      nextRetryAt: null,
    });

    throw new ApiError(503, 'PAYOUT_OUTCOME_UNKNOWN', failureMessage);
  }

  /**
   * A retryable rejection means no transfer was created. Schedule the next
   * attempt with exponential backoff, and stop once the retry budget is spent.
   */
  async scheduleRetry(payout, { failureCode, failureMessage, attemptCount, notify }) {
    const maxAttempts = settings.getMaxTransferAttempts();

    if (attemptCount >= maxAttempts) {
      const message = `Transfer retry budget exhausted after ${attemptCount} attempt(s): ${failureMessage}`;
      await payoutRepository.update(payout.id, {
        status: PAYOUT_STATUS.FAILED,
        failureCode: 'retry_exhausted',
        failureMessage: message,
        nextRetryAt: null,
      });

      logger.error(
        { payoutId: payout.id, attemptCount, maxAttempts, failureCode },
        'Payout transfer retry budget exhausted'
      );

      if (notify) {
        await this.notify(payout, 'failed', message);
      }

      throw new ApiError(502, 'PAYOUT_FAILED', message);
    }

    const delay = settings.getRetryDelayMs(attemptCount);
    const nextRetryAt = new Date(Date.now() + delay);

    await payoutRepository.update(payout.id, {
      status: PAYOUT_STATUS.RETRY_SCHEDULED,
      failureCode,
      failureMessage,
      nextRetryAt,
    });

    logger.warn(
      { payoutId: payout.id, attemptCount, delayMs: delay, nextRetryAt, failureCode },
      'Transient transfer failure; payout retry scheduled'
    );

    throw new ApiError(
      503,
      'PAYOUT_RETRY_SCHEDULED',
      `Transfer attempt failed (${failureCode}); retry scheduled at ${nextRetryAt.toISOString()}`
    );
  }

  async notify(payout, status, reason) {
    try {
      await notificationModule.sendPayoutNotification({
        hotelId: payout.hotel_id,
        ownerId: payout.owner_id,
        payoutId: payout.id,
        status,
        amount: payout.amount,
        currency: payout.currency,
        reason,
      });
    } catch (error) {
      logger.error(
        { payoutId: payout.id, error: error.message },
        'Payout status notification failed'
      );
    }
  }

  /**
   * Classify a failed transfer attempt:
   *
   * - `retryable`: provider rejected the request for a temporary reason and no
   *   transfer exists (balance, rate limit). Safe to retry with a fresh
   *   idempotency key.
   * - `permanent`: provider rejected the request and retrying cannot help
   *   (invalid/closed destination, bad parameters, auth). Terminal failure.
   * - `unknown`: the request may have been applied (timeout, connection reset,
   *   5xx). Keep `processing` and reconcile before retrying.
   */
  classifyTransferError(error) {
    if (!error) return TRANSFER_OUTCOME.UNKNOWN;

    const type = error.type || error.name;
    const statusCode = Number(error.statusCode || error.status || 0);
    const code = error.code;

    if (code && RETRYABLE_TRANSFER_ERROR_CODES.has(code)) {
      return TRANSFER_OUTCOME.RETRYABLE;
    }
    // 429 responses are rejected before processing, so no transfer exists.
    if (type === 'StripeRateLimitError' || statusCode === 429) {
      return TRANSFER_OUTCOME.RETRYABLE;
    }
    if (['StripeConnectionError', 'StripeAPIError'].includes(type)) {
      return TRANSFER_OUTCOME.UNKNOWN;
    }
    if (['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'EPIPE'].includes(code)) {
      return TRANSFER_OUTCOME.UNKNOWN;
    }
    if (statusCode >= 500) return TRANSFER_OUTCOME.UNKNOWN;
    if (statusCode >= 400 && statusCode < 500) {
      return TRANSFER_OUTCOME.PERMANENT;
    }

    return TRANSFER_OUTCOME.UNKNOWN;
  }

  /**
   * Attempt 1 keeps the legacy key so a payout already in flight when the
   * retry state shipped can still be resumed. Retries use a fresh key so they
   * never replay Stripe's cached rejection from the previous attempt.
   */
  transferIdempotencyKey(payout) {
    const attempt = Number(payout.attempt_count) || 0;
    return attempt > 1 ? `payout-${payout.id}-a${attempt}` : `payout-${payout.id}`;
  }

  toMinorUnits(amount) {
    return Math.round(parseFloat(amount) * 100);
  }
}

module.exports = new PayoutTransferService();
