/**
 * Reading and moving a journaled change on disk. Shared by the change itself
 * (to undo a failure before it is final) and by the unlock-time recovery.
 *
 * Every target is always in one of two states, told apart by the SHA-256 of
 * the live file:
 *
 *   old: the live file is the original; the re-sealed bytes wait at
 *        `.<name>.rekey-<id>.new`;
 *   new: the live file is the re-sealed one; the original is kept at
 *        `.<name>.rekey-<id>.old`.
 *
 * Both moves keep that true at every instant. Going forward, a target's
 * original is first given its kept name (a hard link, or a flushed copy) and
 * only then is the re-sealed file renamed over it. Going back, the re-sealed
 * live file is first given its `.new` name and only then is the kept original
 * renamed back. So whatever moment a crash lands on, each file can still go
 * either way, and nothing is deleted until every file has arrived.
 */

import { join } from "node:path";
import {
  keepCopy,
  readRegularFile,
  replaceFile,
  sha256,
  syncDirectory,
  unlinkIfExists,
} from "./files.js";
import {
  clearRekeyJournal,
  rekeyKeptName,
  rekeyTempName,
  writeRekeyJournal,
  type RekeyJournal,
  type RekeyJournalTarget,
} from "./journal.js";

export interface TargetOnDisk {
  readonly target: RekeyJournalTarget;
  readonly live: "old" | "new";
  /** The re-sealed bytes (new password), from the live file or its `.new`. */
  readonly sealedNew: Buffer | null;
  /** The original bytes (old password), from the live file or its `.old`. */
  readonly sealedOld: Buffer | null;
}

/** Test seam: called after each durable step of a move. Throwing stops the move there. */
export type MoveStep = (step: string) => void | Promise<void>;

const paths = (dir: string, journal: RekeyJournal, target: RekeyJournalTarget) => ({
  live: join(dir, target.name),
  temp: join(dir, rekeyTempName(target.name, journal.txId)),
  kept: join(dir, rekeyKeptName(target.name, journal.txId)),
});

function matching(bytes: Buffer | null, expected: string): Buffer | null {
  return bytes !== null && sha256(bytes) === expected ? bytes : null;
}

/**
 * Where each target stands, or `null` when any live file is missing or is
 * neither its original nor its re-sealed bytes (something outside this
 * change touched it: nothing may be moved then).
 */
export function inspectTargets(dir: string, journal: RekeyJournal): TargetOnDisk[] | null {
  const result: TargetOnDisk[] = [];
  for (const target of journal.targets) {
    const at = paths(dir, journal, target);
    const live = readRegularFile(at.live);
    if (live === null) return null;
    const liveSha = sha256(live);
    if (liveSha === target.newSha256) {
      result.push({ target, live: "new", sealedNew: live, sealedOld: matching(readRegularFile(at.kept), target.oldSha256) });
    } else if (liveSha === target.oldSha256) {
      result.push({ target, live: "old", sealedNew: matching(readRegularFile(at.temp), target.newSha256), sealedOld: live });
    } else {
      return null;
    }
  }
  return result;
}

export const canGoForward = (targets: ReadonlyArray<TargetOnDisk>): boolean =>
  targets.every((target) => target.sealedNew !== null);

export const canGoBack = (targets: ReadonlyArray<TargetOnDisk>): boolean =>
  targets.every((target) => target.sealedOld !== null);

/**
 * Put every re-sealed file in place, mark the change committed, then remove
 * the kept originals and the journal. Requires {@link canGoForward}.
 */
export async function goForward(
  dir: string,
  journal: RekeyJournal,
  targets: ReadonlyArray<TargetOnDisk>,
  afterStep?: MoveStep,
): Promise<void> {
  if (!canGoForward(targets)) throw new Error("A re-sealed file is missing.");
  for (const entry of targets) {
    if (entry.live === "new") continue;
    const at = paths(dir, journal, entry.target);
    if (matching(readRegularFile(at.kept), entry.target.oldSha256) === null) {
      unlinkIfExists(at.kept);
      keepCopy(at.live, at.kept);
      syncDirectory(dir);
    }
    await afterStep?.(`original-kept:${entry.target.name}`);
    replaceFile(at.temp, at.live);
    syncDirectory(dir);
    await afterStep?.(`renamed:${entry.target.name}`);
  }
  if (journal.state !== "committed") {
    writeRekeyJournal(dir, { ...journal, state: "committed" });
    await afterStep?.("committed");
  }
  await finishCleanup(dir, journal, afterStep);
}

/**
 * Put every original back, then remove the re-sealed copies and the journal.
 * Requires {@link canGoBack}; only ever run while the journal says
 * `committing`.
 */
export async function goBack(
  dir: string,
  journal: RekeyJournal,
  targets: ReadonlyArray<TargetOnDisk>,
  afterStep?: MoveStep,
): Promise<void> {
  if (journal.state !== "committing" || !canGoBack(targets)) {
    throw new Error("The change cannot be undone from here.");
  }
  for (const entry of targets) {
    if (entry.live === "old") continue;
    const at = paths(dir, journal, entry.target);
    if (matching(readRegularFile(at.temp), entry.target.newSha256) === null) {
      unlinkIfExists(at.temp);
      keepCopy(at.live, at.temp);
      syncDirectory(dir);
    }
    await afterStep?.(`sealed-kept:${entry.target.name}`);
    replaceFile(at.kept, at.live);
    syncDirectory(dir);
    await afterStep?.(`restored:${entry.target.name}`);
  }
  await finishCleanup(dir, journal, afterStep);
}

/** Remove both working names of every target, then the journal. */
async function finishCleanup(
  dir: string,
  journal: RekeyJournal,
  afterStep?: MoveStep,
): Promise<void> {
  for (const target of journal.targets) {
    const at = paths(dir, journal, target);
    unlinkIfExists(at.temp);
    unlinkIfExists(at.kept);
  }
  syncDirectory(dir);
  await afterStep?.("working-files-removed");
  clearRekeyJournal(dir);
  await afterStep?.("journal-cleared");
}
