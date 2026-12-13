/**
 * Set an interrupted password change aside, for the fresh-vault reset.
 *
 * The reset backs up and removes the live vault and keystores. A change
 * journal left behind would then point at files that are gone, and the next
 * unlock of the NEW vault would stop on it as unsafe. So, before the reset
 * removes anything, the journal and every working copy (`.new`, `.old`, a
 * journal staging file) are MOVED, never deleted, into a private folder next
 * to the reset backup: with the backup, they still hold every version of
 * every key the change touched.
 *
 * Idempotent: with nothing to move it creates nothing and returns `null`.
 */

import { existsSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";
import { syncDirectory } from "./files.js";
import { REKEY_JOURNAL_NAME, REKEY_WORKING_FILE } from "./journal.js";

function isChangeFile(name: string): boolean {
  return (
    name === REKEY_JOURNAL_NAME
    || REKEY_WORKING_FILE.test(name)
    || (name.startsWith(`${REKEY_JOURNAL_NAME}.`) && name.endsWith(".tmp"))
  );
}

/** Returns the folder the files were moved to, or `null` when there was nothing to move. */
export function setAsideInterruptedRekey(dir: string, intoDir: string): string | null {
  const from = resolve(dir);
  const names = readdirSync(from).filter(isChangeFile).sort();
  if (names.length === 0) return null;
  const to = resolve(intoDir);
  mkdirSync(to, { recursive: true, mode: 0o700 });
  for (const name of names) {
    const target = join(to, name);
    if (existsSync(target)) throw new Error("A set-aside password change file already exists.");
    renameSync(join(from, name), target);
  }
  syncDirectory(to);
  syncDirectory(from);
  return to;
}
