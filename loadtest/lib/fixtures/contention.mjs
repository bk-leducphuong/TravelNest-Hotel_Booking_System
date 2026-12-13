/**
 * Contention cases and their expected shape.
 *
 * One definition, read by the resolver (validation), the k6 suite (VUs and
 * thresholds), the runner (inventory capacity per case) and the verifier
 * (expected accepted count). If they disagree, a run can look green while
 * violating the invariant.
 *
 * Pure: no k6 or Node-only imports.
 */

export const CONTENTION_CASES = Object.freeze({
  'last-room': {
    capacity: 1,
    attempts: 10,
    replicas: null,
    description: '10 guests request the one remaining room for identical dates',
  },
  'limited-stock': {
    capacity: 5,
    attempts: 20,
    replicas: null,
    description: '20 guests compete for five rooms',
  },
  'duplicate-booking': {
    capacity: 1,
    attempts: 1,
    replicas: 5,
    description: 'identical concurrent booking requests with one Idempotency-Key',
  },
  'cancellation-retry': {
    capacity: 1,
    attempts: 1,
    replicas: 5,
    description: 'concurrent cancellation retries against one prepared booking',
  },
  'hold-expiry': {
    capacity: 1,
    attempts: 10,
    replicas: null,
    description:
      'one unpaid hold is forced to expire, then 10 guests race for the restored room',
  },
  'duplicate-payment-event': {
    capacity: 1,
    attempts: 1,
    replicas: 3,
    description: 'one valid signed payment_intent.succeeded event delivered concurrently',
  },
});

/** Cases whose measured phase is guests competing for holds. */
export const HOLD_CASES = Object.freeze(['last-room', 'limited-stock', 'hold-expiry']);

/** Cases whose measured phase is replaying one request against one prepared effect. */
export const REPLAY_CASES = Object.freeze([
  'duplicate-booking',
  'cancellation-retry',
  'duplicate-payment-event',
]);

export const CONTENTION_CASE_NAMES = Object.freeze(Object.keys(CONTENTION_CASES));

/**
 * Concrete plan for one case against a fixture.
 *
 * @param {string} name
 * @param {{ identities: number }} fixture
 */
export function casePlan(name, { identities }) {
  const spec = CONTENTION_CASES[name];
  if (!spec) throw new Error(`unknown contention case: ${name}`);

  const available = Number.isInteger(identities) && identities > 0 ? identities : 1;

  if (spec.replicas) {
    return {
      case: name,
      capacity: spec.capacity,
      replicas: spec.replicas,
      vuCount: spec.replicas,
      expectedAccepted: null,
      description: spec.description,
    };
  }

  const vuCount = Math.min(spec.attempts, available);
  return {
    case: name,
    capacity: spec.capacity,
    replicas: null,
    vuCount,
    // At most `capacity` holds can be accepted; fewer if there are fewer guests.
    expectedAccepted: Math.min(spec.capacity, vuCount),
    description: spec.description,
  };
}

/** How many identities a case actually needs: all competitors, or just the actor. */
export function identitiesNeeded(name, { identities }) {
  return HOLD_CASES.includes(name) ? identities : 1;
}
