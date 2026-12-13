/**
 * Independent verifier for the provider simulator journal.
 *
 * Financial verification must not reuse the service function that performed the
 * mutation. This module reads the simulator's journal as evidence: which
 * idempotency keys produced which provider objects, whether a lost response
 * left a retrievable effect, and whether each local obligation matches exactly
 * one effect with the expected amount and currency.
 *
 * Pure: the CLI/verifier passes parsed journal entries and obligations in.
 */

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function parseJournal(text) {
  const entries = [];
  for (const line of String(text ?? "").split("\n")) {
    if (line.trim() === "") continue;
    try {
      const entry = JSON.parse(line);
      if (isObject(entry)) entries.push(entry);
    } catch {
      // A truncated final line from a crash is unresolved evidence, not a
      // reason to discard every earlier effect.
    }
  }
  return entries;
}

export function effectEntries(journal) {
  return (Array.isArray(journal) ? journal : []).filter(
    (entry) =>
      entry.kind === "effect" &&
      typeof entry.objectType === "string" &&
      typeof entry.objectId === "string",
  );
}

function normalizeCurrency(value) {
  return typeof value === "string" ? value.toUpperCase() : null;
}

function matchObligation(effect, obligation, defaultKey) {
  const match = isObject(obligation.match) ? obligation.match : null;
  const key = match?.metadataKey ?? defaultKey;
  const value = match?.metadataValue ?? obligation.id;
  if (!key || value === undefined || value === null) return false;
  return effect.metadata?.[key] === String(value);
}

/**
 * @param {object} input
 * @param {object[]} input.journal journal entries
 * @param {object[]} input.obligations local obligations, each `{id, amount, currency, match?}`
 * @param {string} [input.defaultMatchKey] metadata key linking an effect to an obligation
 * @param {string} [input.label] check label prefix
 */
export function verifyProviderEffects({
  journal = [],
  obligations = [],
  defaultMatchKey = "obligation_id",
  label = "provider",
  objectTypes = null,
} = {}) {
  const allowedTypes = Array.isArray(objectTypes) ? new Set(objectTypes) : null;
  const effects = effectEntries(journal).filter(
    (entry) => !allowedTypes || allowedTypes.has(entry.objectType),
  );
  const checks = [];

  const matched = new Map();
  for (const obligation of obligations) {
    const candidates = effects.filter((effect) =>
      matchObligation(effect, obligation, defaultMatchKey),
    );
    matched.set(obligation.id, candidates);
    checks.push({
      id: `${label}-effect-count-${obligation.id}`,
      ok: candidates.length === 1,
      message:
        candidates.length === 1
          ? null
          : `expected exactly one ${label} effect for obligation ${obligation.id}, found ${candidates.length}`,
      expected: 1,
      observed: candidates.length,
    });

    if (candidates.length === 1) {
      const effect = candidates[0];
      if (obligation.amount !== undefined) {
        checks.push({
          id: `${label}-amount-${obligation.id}`,
          ok: Number(effect.amount) === Number(obligation.amount),
          message:
            Number(effect.amount) === Number(obligation.amount)
              ? null
              : `effect ${effect.objectId} amount ${effect.amount} does not match ${obligation.amount}`,
        });
      }
      if (obligation.currency !== undefined) {
        checks.push({
          id: `${label}-currency-${obligation.id}`,
          ok:
            normalizeCurrency(effect.currency) ===
            normalizeCurrency(obligation.currency),
          message: null,
        });
      }
    }
  }

  const matchedIds = new Set(
    [...matched.values()].flat().map((effect) => effect.objectId),
  );
  const unmatched = effects.filter(
    (effect) => !matchedIds.has(effect.objectId),
  );
  checks.push({
    id: `${label}-no-unmatched-effects`,
    ok: unmatched.length === 0,
    message:
      unmatched.length === 0
        ? null
        : `${unmatched.length} ${label} effect(s) do not match any obligation: ${unmatched
            .map((effect) => effect.objectId)
            .join(", ")}`,
  });

  const objectIds = effects.map((effect) => effect.objectId);
  const duplicateEffects = objectIds.filter(
    (id, index) => objectIds.indexOf(id) !== index,
  );
  checks.push({
    id: `${label}-distinct-effects`,
    ok: duplicateEffects.length === 0,
    message:
      duplicateEffects.length === 0
        ? null
        : `duplicate ${label} effects: ${[...new Set(duplicateEffects)].join(", ")}`,
  });

  const keys = new Map();
  for (const effect of effects) {
    if (!effect.idempotencyKey) continue;
    if (!keys.has(effect.idempotencyKey))
      keys.set(effect.idempotencyKey, new Set());
    keys.get(effect.idempotencyKey).add(effect.objectId);
  }
  const conflictingKeys = [...keys.entries()].filter(([, ids]) => ids.size > 1);
  checks.push({
    id: `${label}-idempotency-keys-single-effect`,
    ok: conflictingKeys.length === 0,
    message:
      conflictingKeys.length === 0
        ? null
        : `idempotency keys produced multiple effects: ${conflictingKeys
            .map(([key, ids]) => `${key}=>${[...ids].join("|")}`)
            .join(", ")}`,
  });

  const lost = effects.filter(
    (effect) => effect.outcome === "accepted-lost-response",
  );
  const lostUnretrievable = lost.filter((effect) => !effect.objectId);
  checks.push({
    id: `${label}-lost-response-retrievable`,
    ok: lostUnretrievable.length === 0,
    message:
      lostUnretrievable.length === 0
        ? null
        : `${lostUnretrievable.length} accepted effect(s) were lost without an id`,
  });

  const failed = checks.filter((check) => check.ok === false);
  return {
    ok: failed.length === 0,
    checks,
    summary: {
      obligations: obligations.length,
      effects: effects.length,
      lostResponses: lost.length,
      failedChecks: failed.length,
    },
  };
}
