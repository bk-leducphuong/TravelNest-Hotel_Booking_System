const ApiError = require('@utils/ApiError');
const { auditService } = require('@platform/audit');
const { publish, DOMAIN_EVENTS } = require('@platform/events');

const payoutRepository = require('../../infrastructure/payout.repository');
const payoutService = require('../payout.service');
const { isProcessable } = require('../../domain/payout-rules');

/**
 * Execute a processable payout: creates the Stripe transfer to the connected
 * account, writes the ledger entry and notifies the owner (via payout.service).
 * Retryable provider failures are rescheduled, not failed.
 */
async function processPayout(payoutId, { actorUserId, requestId, force = false } = {}) {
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

  try {
    // Admin-initiated processing passes force=true so an operator may retry
    // before the automatic backoff window elapses. Recovery jobs pass false
    // and respect `next_retry_at`.
    const processed = await payoutService.processStripeTransfer(payoutId, { force });

    await auditService.record({
      actorUserId,
      actorType: actorUserId ? 'user' : 'system',
      action: 'payout.processed',
      entityType: 'payout',
      entityId: payoutId,
      hotelId: payout.hotel_id,
      before: { status: 'pending' },
      after: { status: 'paid', providerTransferId: processed.provider_transfer_id },
      requestId,
    });

    await publish(DOMAIN_EVENTS.PAYOUT_PAID, {
      payoutId,
      hotelId: payout.hotel_id,
      ownerId: payout.owner_id,
      amount: parseFloat(payout.amount),
      currency: payout.currency,
    });

    return processed;
  } catch (error) {
    const needsReconciliation = ['PAYOUT_OUTCOME_UNKNOWN', 'PAYOUT_SETTLEMENT_FAILED'].includes(
      error.code
    );
    const retryScheduled = error.code === 'PAYOUT_RETRY_SCHEDULED';
    const afterStatus = retryScheduled
      ? 'retry_scheduled'
      : needsReconciliation
        ? 'processing'
        : 'failed';

    await auditService.record({
      actorUserId,
      actorType: actorUserId ? 'user' : 'system',
      action: retryScheduled
        ? 'payout.retry_scheduled'
        : needsReconciliation
          ? 'payout.processing_unknown'
          : 'payout.failed',
      entityType: 'payout',
      entityId: payoutId,
      hotelId: payout.hotel_id,
      after: { status: afterStatus, error: error.message },
      requestId,
    });

    // A scheduled retry is neither a reconciliation case nor an owner-facing
    // failure; only emit the failure event once the payout is terminal.
    if (!needsReconciliation && !retryScheduled) {
      await publish(DOMAIN_EVENTS.PAYOUT_FAILED, {
        payoutId,
        hotelId: payout.hotel_id,
        ownerId: payout.owner_id,
        amount: parseFloat(payout.amount),
        currency: payout.currency,
        error: error.message,
      });
    }

    if (error instanceof ApiError) {
      throw error;
    }

    throw new ApiError(502, 'PAYOUT_FAILED', error.message || 'Payout processing failed');
  }
}

module.exports = { processPayout };
