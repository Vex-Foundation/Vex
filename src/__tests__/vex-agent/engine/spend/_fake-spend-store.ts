/**
 * An in-memory stand-in for the two spending-limits repos, so a gate test can
 * run the REAL guard (`engine/spend/index.ts`) end to end: the limits a test
 * sets, the reservations the guard makes, and the settlement the gate does.
 *
 * Use it from a `vi.mock` factory:
 *
 *   vi.mock("@vex-agent/db/repos/spend-limits.js", async () =>
 *     (await import("./_fake-spend-store.js")).fakeSpendLimitsModule());
 *   vi.mock("@vex-agent/db/repos/spend-ledger.js", async () =>
 *     (await import("./_fake-spend-store.js")).fakeSpendLedgerModule());
 *
 * Admissions are serialized, as the real advisory lock serializes them.
 */

import type { SpendLimitsRow } from "@vex-agent/db/repos/spend-limits.js";
import type { ReserveSpendInput, SpendAdmissionTx } from "@vex-agent/db/repos/spend-ledger.js";

export interface FakeLedgerRow {
  readonly id: string;
  readonly input: ReserveSpendInput;
  status: "reserved" | "committed" | "released";
}

export const fakeSpendStore = {
  limits: seedLimits(),
  ledger: [] as FakeLedgerRow[],
  readThrows: false,
};

export function seedLimits(overrides: Partial<SpendLimitsRow> = {}): SpendLimitsRow {
  return {
    perTradeUsd: 100,
    dailyUsd: 500,
    paused: false,
    confirmedAt: null,
    revision: 1,
    updatedAt: "2026-12-14T00:00:00.000Z",
    ...overrides,
  };
}

export function resetFakeSpendStore(overrides: Partial<SpendLimitsRow> = {}): void {
  fakeSpendStore.limits = seedLimits(overrides);
  fakeSpendStore.ledger = [];
  fakeSpendStore.readThrows = false;
}

function used(): number {
  return fakeSpendStore.ledger
    .filter((row) => row.status !== "released")
    .reduce((sum, row) => sum + row.input.usd, 0);
}

async function readLimits(): Promise<SpendLimitsRow> {
  if (fakeSpendStore.readThrows) throw new Error("database unavailable");
  return fakeSpendStore.limits;
}

let tail: Promise<void> = Promise.resolve();
let counter = 0;

export function fakeSpendLimitsModule() {
  return {
    readSpendLimits: readLimits,
    readSpendLimitsWith: readLimits,
    usedLast24hUsd: async () => used(),
  };
}

export function fakeSpendLedgerModule() {
  return {
    withSpendAdmissionLock: async <T>(
      _readLimits: unknown,
      fn: (tx: SpendAdmissionTx) => Promise<T>,
    ): Promise<T> => {
      const previous = tail;
      let release: () => void = () => undefined;
      tail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      try {
        return await fn({
          readLimits,
          expireOpenReservations: async () => 0,
          usedLast24hUsd: async () => used(),
          reserve: async (input: ReserveSpendInput) => {
            counter += 1;
            const id = `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`;
            fakeSpendStore.ledger.push({ id, input, status: "reserved" });
            return id;
          },
        });
      } finally {
        release();
      }
    },
    settleSpendReservation: async (id: string, outcome: "committed" | "released") => {
      const row = fakeSpendStore.ledger.find((r) => r.id === id && r.status === "reserved");
      if (row === undefined) return false;
      row.status = outcome;
      return true;
    },
  };
}

/**
 * For a suite that pins Full access's behaviour with NO spending limit set:
 * both limits off and not paused, so the guard answers `not_covered` without
 * a database, exactly as the product does once the person turns them off.
 */
export function fakeSpendLimitsModuleLimitsOff() {
  resetFakeSpendStore({ perTradeUsd: null, dailyUsd: null });
  return fakeSpendLimitsModule();
}
