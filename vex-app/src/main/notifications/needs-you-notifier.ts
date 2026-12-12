/**
 * THE "VEX NEEDS YOU" NOTIFIER: a system notification when something starts
 * waiting for the user while Vex is in the background, one more when an
 * approval is about to expire, and the Needs you count on the app icon.
 *
 * WHAT. The entries come from `@shared/needs-you-entries.ts`, the same rules
 * the in-app Needs you list counts by, over the same reads, so the
 * notification, the badge and the in-app count agree.
 *
 * WHEN. Each `refresh()` reads everything that waits and:
 *
 *   1. sets the badge to the count (0 clears it), or clears it while the
 *      "Show a count on the app icon" switch is off;
 *   2. forgets every key that stopped waiting (handled, expired), so the
 *      ledger holds only what waits now;
 *   3. for each item not yet covered: while a Vex window is focused and
 *      visible, or the switch is off, marks it covered without a word (the
 *      in-app UI shows it, or the user asked for silence); otherwise holds it
 *      for `coalesceMs` so a burst becomes ONE notification;
 *   4. for each covered approval whose expiry is `warnBeforeMs` or less
 *      away, raises the expiry warning once. An approval that arrived already
 *      that close is not warned again: its arrival was the notification.
 *
 * ONCE PER ITEM. Covered keys live in the ledger (`needs-you-ledger.ts`),
 * which survives a restart; a key leaves it only when its item stops waiting,
 * so a mission that pauses again later is a new occurrence and notifies again.
 *
 * WHAT IT NEVER DOES. It shows generic words only (`needs-you-copy.ts`), and
 * a click only opens: `open` brings Vex forward on the item, or on the Needs
 * you page when it is gone. Nothing here approves, rejects or answers.
 *
 * Every effect is injected, so the tests drive it with fake timers and no OS.
 */

import type { NeedsYouEntry } from "@shared/needs-you-entries.js";
import {
  NEEDS_YOU_NOTICE_TITLE,
  needsYouArrivalBody,
  needsYouExpiryBody,
} from "./needs-you-copy.js";
import type { NeedsYouLedgerStore } from "./needs-you-ledger.js";

/** Several items arriving within this window become one notification. */
export const NEEDS_YOU_COALESCE_MS = 3_000;

/** The expiry warning fires this long before an approval expires. */
export const NEEDS_YOU_WARN_BEFORE_MS = 10 * 60 * 1000;

export interface NeedsYouSnapshot {
  readonly entries: readonly NeedsYouEntry[];
}

export interface NeedsYouNotifierSettings {
  /** "Notify me when Vex needs you". */
  readonly notify: boolean;
  /** "Show a count on the app icon". */
  readonly badge: boolean;
}

export interface NeedsYouNotice {
  readonly title: string;
  readonly body: string;
  readonly onClick: () => void;
}

export interface NeedsYouNotifierDeps {
  /** Everything waiting, or `null` when a read failed: nothing changes then. */
  readonly read: () => Promise<NeedsYouSnapshot | null>;
  readonly settings: () => Promise<NeedsYouNotifierSettings>;
  /** A Vex window is focused and visible: the in-app UI covers it. */
  readonly isFocused: () => boolean;
  readonly show: (notice: NeedsYouNotice) => void;
  readonly setBadge: (count: number) => void;
  /** Bring Vex forward on this item's key, or on the Needs you page for `null`. */
  readonly open: (key: string | null) => void;
  readonly ledger: NeedsYouLedgerStore;
  readonly onError?: (cause: unknown) => void;
  readonly coalesceMs?: number;
  readonly warnBeforeMs?: number;
}

export interface NeedsYouNotifier {
  /** Read again and act. A call while one runs folds into one more run. */
  readonly refresh: () => Promise<void>;
  /** Stop: the held burst is dropped and no timer stays armed. */
  readonly dispose: () => void;
}

function remainingMs(entry: NeedsYouEntry, nowMs: number): number | null {
  if (entry.kind !== "approval" || entry.expiresAt === null) return null;
  const at = Date.parse(entry.expiresAt);
  return Number.isFinite(at) ? at - nowMs : null;
}

export function createNeedsYouNotifier(deps: NeedsYouNotifierDeps): NeedsYouNotifier {
  const coalesceMs = deps.coalesceMs ?? NEEDS_YOU_COALESCE_MS;
  const warnBeforeMs = deps.warnBeforeMs ?? NEEDS_YOU_WARN_BEFORE_MS;
  const notified = new Set<string>();
  const warned = new Set<string>();
  const held = new Map<string, NeedsYouEntry>();
  let loaded = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waiting = 0;
  let settings: NeedsYouNotifierSettings = { notify: true, badge: true };
  let running: Promise<void> | null = null;
  let again = false;
  let saving: Promise<void> = Promise.resolve();

  const fail = (cause: unknown): void => {
    deps.onError?.(cause);
  };

  const persist = (): void => {
    const state = { notified: [...notified], warned: [...warned] };
    saving = saving.then(() => deps.ledger.save(state)).catch(fail);
  };

  const clearTimer = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  /** Covered: notified, or seen in the app. Arriving inside the warning window covers the warning too. */
  const cover = (entry: NeedsYouEntry, nowMs: number): void => {
    notified.add(entry.key);
    const left = remainingMs(entry, nowMs);
    if (left !== null && left <= warnBeforeMs) warned.add(entry.key);
  };

  const quiet = (): boolean => !settings.notify || deps.isFocused();

  const flush = (): void => {
    timer = null;
    if (disposed || held.size === 0) return;
    const arrived = [...held.values()];
    held.clear();
    const nowMs = Date.now();
    if (!quiet()) {
      const [only] = arrived;
      const key = arrived.length === 1 && only !== undefined ? only.key : null;
      deps.show({
        title: NEEDS_YOU_NOTICE_TITLE,
        body: needsYouArrivalBody(arrived, waiting),
        onClick: () => deps.open(key),
      });
    }
    for (const entry of arrived) cover(entry, nowMs);
    persist();
  };

  const evaluate = async (): Promise<void> => {
    if (!loaded) {
      const state = await deps.ledger.load();
      for (const key of state.notified) notified.add(key);
      for (const key of state.warned) warned.add(key);
      loaded = true;
    }
    const snapshot = await deps.read();
    if (snapshot === null || disposed) return;
    settings = await deps.settings();
    if (disposed) return;
    const { entries } = snapshot;
    waiting = entries.length;
    deps.setBadge(settings.badge ? entries.length : 0);

    const present = new Set(entries.map((entry) => entry.key));
    let changed = false;
    for (const set of [notified, warned]) {
      for (const key of [...set]) {
        if (present.has(key)) continue;
        set.delete(key);
        changed = true;
      }
    }
    for (const key of [...held.keys()]) if (!present.has(key)) held.delete(key);
    if (held.size === 0) clearTimer();

    const nowMs = Date.now();
    const fresh = entries.filter((entry) => !notified.has(entry.key) && !held.has(entry.key));
    if (quiet()) {
      for (const entry of [...held.values(), ...fresh]) cover(entry, nowMs);
      changed ||= held.size > 0 || fresh.length > 0;
      held.clear();
      clearTimer();
    } else if (fresh.length > 0) {
      for (const entry of fresh) held.set(entry.key, entry);
      timer ??= setTimeout(flush, coalesceMs);
    }

    const due: { readonly entry: NeedsYouEntry; readonly left: number }[] = [];
    for (const entry of entries) {
      if (!notified.has(entry.key) || warned.has(entry.key)) continue;
      const left = remainingMs(entry, nowMs);
      if (left !== null && left > 0 && left <= warnBeforeMs) due.push({ entry, left });
    }
    if (due.length > 0) {
      if (!quiet()) {
        const soonest = Math.min(...due.map((item) => item.left));
        const [only] = due;
        const key = due.length === 1 && only !== undefined ? only.entry.key : null;
        deps.show({
          title: NEEDS_YOU_NOTICE_TITLE,
          body: needsYouExpiryBody(due.length, Math.ceil(soonest / 60_000)),
          onClick: () => deps.open(key),
        });
      }
      for (const item of due) warned.add(item.entry.key);
      changed = true;
    }
    if (changed) persist();
  };

  const refresh = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (running !== null) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await evaluate();
        } while (again && !disposed);
      } catch (cause) {
        fail(cause);
      } finally {
        running = null;
      }
    })();
    return running;
  };

  return {
    refresh,
    dispose: () => {
      disposed = true;
      held.clear();
      clearTimer();
    },
  };
}
