/**
 * The in-process signal that spending limits or the spend ledger moved.
 *
 * Fired after a limits write and after any ledger insert or update, so main
 * can push the fresh view to every window. A listener that throws is logged
 * and skipped: a broken subscriber must never fail the money path that fired
 * the signal, and must never stop the next listener from hearing it.
 *
 * Re-exported for callers as `subscribeSpendChanges` from
 * `engine/spend/index.ts`.
 */

import logger from "@utils/logger.js";

const listeners = new Set<() => void>();

export function subscribeSpendChanges(listener: () => void): () => void {
  // A wrapper per subscription, so subscribing the same function twice gives
  // two independent unsubscribes.
  const entry = (): void => listener();
  listeners.add(entry);
  return () => {
    listeners.delete(entry);
  };
}

export function notifySpendChanged(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (err) {
      logger.warn("spend.changes.listener_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
