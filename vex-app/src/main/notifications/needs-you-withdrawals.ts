/**
 * The withdrawal check, as the Needs you notifier sees it: the answer of the
 * LAST read the app already made (`vex.vexCloud.withdrawalNotices`, which the
 * Needs you list polls), never a read of its own. The notifier adds no
 * network call: it counts a withdrawal you did not start exactly when the
 * in-app list does.
 *
 * The same rules as the in-app list (`needsYouWithdrawalReadOf`): a signed-in
 * read sets the notices, signed out or locked clears them, and a failed read
 * keeps the last ones known. Only the id and the release time are kept,
 * never the amount or the destination.
 */

import type { VexCloudWithdrawalNoticesResult } from "@shared/schemas/vex-cloud-funding.js";
import type { NeedsYouWithdrawalRow } from "@shared/needs-you-entries.js";

let known: readonly NeedsYouWithdrawalRow[] = [];
const listeners = new Set<() => void>();

/** Record one read's outcome; listeners hear only a change. */
export function recordWithdrawalNoticesRead(
  outcome: { readonly ok: true; readonly value: VexCloudWithdrawalNoticesResult } | { readonly ok: false },
): void {
  if (!outcome.ok) return;
  const next =
    outcome.value.state === "signed_in"
      ? outcome.value.notices.map((notice) => ({ withdrawalId: notice.withdrawalId, releaseAt: notice.releaseAt }))
      : [];
  const same =
    next.length === known.length &&
    next.every((row, index) => row.withdrawalId === known[index]?.withdrawalId && row.releaseAt === known[index]?.releaseAt);
  if (same) return;
  known = next;
  for (const listener of listeners) listener();
}

export function knownWithdrawalNotices(): readonly NeedsYouWithdrawalRow[] {
  return known;
}

export function onWithdrawalNoticesChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test seam. */
export function resetWithdrawalNoticesForTests(): void {
  known = [];
  listeners.clear();
}
