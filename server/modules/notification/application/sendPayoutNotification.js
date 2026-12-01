const inboundEventRepository = require('../infrastructure/inbound-event.repository');

/** Queue the same local event for direct payout callers and payout webhooks.
 * Local payout amounts are already major units. Recipient resolution/rendering
 * happen in the worker; notification creation never runs in the payment path.
 */
async function sendPayoutNotification(data, options = {}) {
  const payoutId = data.payoutId || data.transactionId;
  if (!payoutId || !['completed', 'failed'].includes(data.status)) {
    throw new Error('Payout notification requires an ID and terminal status');
  }
  return inboundEventRepository.record(
    `payout:${payoutId}:${data.status}`,
    `payout.${data.status}`,
    { ...data, payoutId },
    options
  );
}

module.exports = { sendPayoutNotification };
