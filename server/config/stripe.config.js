require('dotenv').config({
  path: `.env.${process.env.NODE_ENV}`,
});
const logger = require('@config/logger.config');

/**
 * Build the Stripe SDK client.
 *
 * `STRIPE_API_BASE` points the same SDK at the lab simulator. That is an
 * explicitly isolated mode: it is refused in production and requires
 * `STRIPE_SIMULATOR_ALLOW=1`, so a stray environment variable cannot silently
 * turn real payments into simulated ones.
 */
function createStripeClient(secretKey) {
  const base = process.env.STRIPE_API_BASE;
  const apiVersion = '2024-12-18.acacia';

  if (base) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'STRIPE_API_BASE is set in production; refusing to use the lab payment simulator'
      );
    }
    if (process.env.STRIPE_SIMULATOR_ALLOW !== '1') {
      throw new Error(
        'STRIPE_API_BASE requires STRIPE_SIMULATOR_ALLOW=1; refusing simulator mode without an explicit lab opt-in'
      );
    }

    let url;
    try {
      url = new URL(base);
    } catch {
      throw new Error(`STRIPE_API_BASE is not a valid URL: ${base}`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('STRIPE_API_BASE must use http or https');
    }
    if (url.pathname !== '/' && url.pathname !== '') {
      throw new Error('STRIPE_API_BASE must not contain a path');
    }

    const client = require('stripe')(secretKey, {
      host: url.hostname,
      port: Number(url.port || (url.protocol === 'https:' ? 443 : 80)),
      protocol: url.protocol.replace(':', ''),
      apiVersion,
      // A lost response is a scenario, not something the SDK should silently
      // retry behind the experiment's back.
      maxNetworkRetries: 0,
      timeout: 30000,
    });

    return { client, providerMode: 'simulator', apiBase: `${url.origin}` };
  }

  return {
    client: require('stripe')(secretKey, {
      apiVersion,
      maxNetworkRetries: 2,
      timeout: 30000,
    }),
    providerMode: 'stripe',
    apiBase: null,
  };
}

let config = {};
const simulatorBase = process.env.STRIPE_API_BASE;
if (!process.env.STRIPE_SECRET_KEY && !simulatorBase) {
  logger.warn('Stripe secret key is not set. Stripe functionality will be unavailable.');
} else {
  const secretKey = process.env.STRIPE_SECRET_KEY || 'sk_test_simulator';
  const built = createStripeClient(secretKey);

  config = {
    secretKey,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
    publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
    client: built.client,
    providerMode: built.providerMode,
    apiBase: built.apiBase,
    // Stripe-specific settings
    apiVersion: '2024-12-18.acacia', // Lock API version for consistency
    maxNetworkRetries: built.providerMode === 'simulator' ? 0 : 2,
    timeout: 30000, // 30 seconds
  };

  if (built.providerMode === 'simulator') {
    logger.warn(
      { apiBase: built.apiBase },
      'Stripe is using the lab provider simulator; no real money can move'
    );
  }
}

module.exports = config;
