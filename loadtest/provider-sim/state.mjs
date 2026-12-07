/**
 * Durable state and idempotency store for the lab payment-provider simulator.
 *
 * The point of this store is the property Jest mocks cannot provide across
 * processes: a request and its retry with the same idempotency key produce one
 * external effect, and that effect is still retrievable after the API or worker
 * process restarts. State is a JSON snapshot; every accepted effect is appended
 * to a JSONL journal before the response leaves the process.
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

export const STATE_SCHEMA_VERSION = 1;

const COLLECTIONS = [
  "customers",
  "payment_intents",
  "charges",
  "refunds",
  "setup_intents",
  "payment_methods",
  "accounts",
  "transfers",
  "events",
];

function emptyState() {
  return {
    schemaVersion: STATE_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    counters: {},
    idempotency: {},
    sequence: {},
    ...Object.fromEntries(COLLECTIONS.map((name) => [name, {}])),
  };
}

function readJson(file) {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/**
 * @param {{stateDir: string, fs?: object}} options
 */
export function createStore({ stateDir, fs = {} } = {}) {
  const io = {
    appendFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    renameSync,
    writeFileSync,
    ...fs,
  };
  const dir = path.resolve(stateDir ?? ".provider-sim");
  io.mkdirSync(dir, { recursive: true });
  const statePath = path.join(dir, "state.json");
  const journalPath = path.join(dir, "journal.jsonl");

  const state = readJson(statePath) ?? emptyState();
  for (const name of COLLECTIONS) {
    if (!state[name] || typeof state[name] !== "object") state[name] = {};
  }
  state.counters ??= {};
  state.idempotency ??= {};
  state.sequence ??= {};

  function snapshot() {
    const temporary = `${statePath}.tmp`;
    io.writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`);
    io.renameSync(temporary, statePath);
  }

  /**
   * Persist synchronously before the caller answers. Load tests are low-rate on
   * the provider side; correctness of the durable effect matters more than a
   * microsecond of write throughput.
   */
  function commit() {
    snapshot();
  }

  function nextId(prefix) {
    const next = (state.counters[prefix] ?? 0) + 1;
    state.counters[prefix] = next;
    return `${prefix}_sim_${String(next).padStart(6, "0")}`;
  }

  function appendJournal(entry) {
    io.appendFileSync(
      journalPath,
      `${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`,
    );
  }

  function nextSequence(name) {
    const next = state.sequence[name] ?? 0;
    state.sequence[name] = next + 1;
    return next;
  }

  function findByName(collection, field, value) {
    return (
      Object.values(state[collection] ?? {}).find(
        (object) => object && object[field] === value,
      ) ?? null
    );
  }

  return {
    state,
    dir,
    statePath,
    journalPath,
    commit,
    nextId,
    appendJournal,
    nextSequence,
    findByName,
    get(collection, id) {
      return state[collection]?.[id] ?? null;
    },
    put(collection, object) {
      state[collection][object.id] = object;
      return object;
    },
    list(collection) {
      return Object.values(state[collection] ?? {});
    },
    getIdempotency(key) {
      return key ? (state.idempotency[key] ?? null) : null;
    },
    setIdempotency(key, record) {
      if (!key) return;
      state.idempotency[key] = record;
    },
    snapshot,
  };
}
