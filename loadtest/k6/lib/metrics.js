/**
 * Custom metrics. Defined once per VU; every module imports these instances so
 * k6 never sees a duplicate metric name.
 */

import { Counter } from 'k6/metrics';

/**
 * HTTP 429s. A non-zero count means the run measured the rate limiter rather
 * than the API, so the read path fails on it and the summary verdict rejects it.
 */
export const rateLimited = new Counter('rate_limited');

/**
 * Funnel iterations that could not complete the happy path (missing inventory
 * between setup and now, no hold id, no booking id, no payment intent).
 */
export const funnelBroken = new Counter('funnel_broken');
