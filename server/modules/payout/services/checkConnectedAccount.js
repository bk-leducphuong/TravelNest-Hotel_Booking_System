const ApiError = require('@shared/ApiError');

const connectedAccountRepository = require('../repositories/connected-account.repository');
const { isStripeConfigured } = require('../adapters/stripe-client');
const { isAccountPayoutReady } = require('../rules/payout-rules');
const { resolveConnectedAccountScope } = require('./connected-account-scope');

/**
 * Report whether a hotel/owner has a payout-ready connected account.
 */
async function checkConnectedAccount({
  hotelId,
  ownerId,
  actorUserId,
  actorHotelId,
  isPlatformStaff,
} = {}) {
  const scope = await resolveConnectedAccountScope({
    hotelId,
    ownerId,
    actorUserId,
    actorHotelId,
    isPlatformStaff,
  });

  if (!scope.hotelId && !scope.ownerId) {
    throw new ApiError(400, 'MISSING_FILTER', 'Provide hotelId or ownerId');
  }

  const account = await connectedAccountRepository.findExisting({
    hotelId: scope.hotelId,
    ownerId: scope.ownerId,
  });

  return {
    configured: isStripeConfigured(),
    hasAccount: Boolean(account),
    payoutReady: isAccountPayoutReady(account),
    account: account || null,
  };
}

module.exports = { checkConnectedAccount };
