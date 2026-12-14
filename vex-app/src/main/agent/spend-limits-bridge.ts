/**
 * Engine -> renderer spending-limits bridge.
 *
 * Subscribes to the engine's in-process spend signal
 * (`src/vex-agent/db/repos/spend-changes.ts`, re-exported as
 * `subscribeSpendChanges`), which fires after a limits write and after any
 * ledger change. On a signal it reads a FRESH view (the signal carries no
 * payload: the database is the truth), validates it with the shared schema,
 * and broadcasts it to every window on `EV.settings.spendLimitsChanged`.
 *
 * AT MOST ONE BROADCAST EVERY 250ms. A burst of signals (a reservation and its
 * commit, a write and its ledger touch) becomes one read and one broadcast;
 * the first signal after a quiet spell goes out at once. Reads never overlap,
 * so an older read can never land after a newer one.
 *
 * Import discipline: the signal module is a leaf with no DB import; the view
 * reader loads on the first signal, never at mount.
 */

import { EV } from "@shared/ipc/channels.js";
import { spendLimitsViewSchema, type SpendLimitsView } from "@shared/schemas/spend-limits.js";
import { subscribeSpendChanges } from "@vex-agent/db/repos/spend-changes.js";
import { broadcastToAllWindows } from "../lifecycle/broadcast.js";
import { log } from "../logger/index.js";

export const SPEND_LIMITS_BROADCAST_INTERVAL_MS = 250;

export interface SpendLimitsBridgeDeps {
  readonly subscribe: (listener: () => void) => () => void;
  readonly readView: () => Promise<SpendLimitsView>;
  readonly broadcast: (channel: string, payload: unknown) => void;
  readonly now: () => number;
  readonly setTimer: (run: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer: (timer: ReturnType<typeof setTimeout>) => void;
}

const DEFAULT_DEPS: SpendLimitsBridgeDeps = {
  subscribe: subscribeSpendChanges,
  readView: async () => {
    const { readSpendLimitsView } = await import("@vex-agent/engine/spend/index.js");
    return readSpendLimitsView();
  },
  broadcast: broadcastToAllWindows,
  now: () => Date.now(),
  setTimer: (run, ms) => setTimeout(run, ms),
  clearTimer: (timer) => clearTimeout(timer),
};

/** Subscribe the signal. Returns the teardown the caller pushes into its cleanup. */
export function setupSpendLimitsBridge(deps: SpendLimitsBridgeDeps = DEFAULT_DEPS): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let reading = false;
  let dirty = false;
  let stopped = false;
  let lastStartedAt = Number.NEGATIVE_INFINITY;

  function schedule(): void {
    if (stopped || timer !== null || reading || !dirty) return;
    const wait = Math.max(0, lastStartedAt + SPEND_LIMITS_BROADCAST_INTERVAL_MS - deps.now());
    timer = deps.setTimer(() => {
      timer = null;
      void flush();
    }, wait);
  }

  async function flush(): Promise<void> {
    if (stopped) return;
    reading = true;
    dirty = false;
    lastStartedAt = deps.now();
    try {
      const view = await deps.readView();
      const parsed = spendLimitsViewSchema.safeParse(view);
      if (!parsed.success) {
        log.warn("[agent:spend-limits-bridge] dropped an invalid view", { issues: parsed.error.issues });
      } else if (!stopped) {
        deps.broadcast(EV.settings.spendLimitsChanged, parsed.data);
      }
    } catch (cause) {
      log.warn("[agent:spend-limits-bridge] could not read the spending limits", cause instanceof Error ? cause.name : "unknown");
    } finally {
      reading = false;
      schedule();
    }
  }

  const unsubscribe = deps.subscribe(() => {
    dirty = true;
    schedule();
  });

  return () => {
    stopped = true;
    unsubscribe();
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
  };
}
