/**
 * Change the master password on disk: re-seal the secret vault and every
 * wallet keystore it protects under the new password, crash-safely.
 *
 * ## The order, and why nothing can be lost
 *
 *   1. PREPARE, per file: read the original, open it with the old password,
 *      seal the plaintext with the new password under a fresh salt and IV,
 *      and write that to `.<name>.rekey-<id>.new` beside it (a new file,
 *      owner-only, flushed). The directory is flushed.
 *   2. VERIFY, per file: read each `.new` back from disk, open it with the
 *      new password and compare the plaintext with the original's, byte for
 *      byte. Then check that no original changed since step 1.
 *      Any failure up to here removes the `.new` files and changes nothing.
 *   3. JOURNAL: write `.password-rekey-journal.json` (state `committing`,
 *      each file's hash before and after), flushed, before any original is
 *      touched.
 *   4. REPLACE, per file: give the original a second name,
 *      `.<name>.rekey-<id>.old` (a hard link, or a flushed copy), then rename
 *      the `.new` over it and flush the directory.
 *   5. COMMIT: the journal becomes `committed`. This is the moment the change
 *      is final: from here only the new password opens these files.
 *   6. CLEAN UP: remove the `.old` names, then the journal.
 *
 * A failure in steps 3 and 4 in this process is undone at once (we know both
 * passwords): every original is put back, the `.new` files and the journal
 * removed, and the caller hears that nothing changed. If even that cannot
 * finish, the journal stays and the caller must lock the session: the next
 * unlock finishes the job (`recovery.ts`). A failure in step 6 leaves the
 * journal `committed`; the change stands and the next unlock removes the rest.
 *
 * This module does no locking of its own. The caller holds the vault's file
 * queue, the wallet lock and the signing lock (see the app's
 * `secrets/password-change.ts`), so nothing reads or writes these files while
 * it runs. It never logs, and never puts a password or a plaintext in an error.
 */

import { readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { canGoBack, goBack, inspectTargets, type MoveStep } from "./apply.js";
import { keystoreCodec, vaultCodec, type RekeyCodec, type RekeyTargetKind } from "./codecs.js";
import {
  keepCopy,
  readRegularFile,
  replaceFile,
  sha256,
  syncDirectory,
  unlinkIfExists,
  writeNewFileDurable,
} from "./files.js";
import {
  REKEY_JOURNAL_NAME,
  REKEY_WORKING_FILE,
  isRekeyableName,
  newRekeyTxId,
  readRekeyJournal,
  rekeyKeptName,
  rekeyTempName,
  writeRekeyJournal,
  type RekeyJournal,
} from "./journal.js";

export interface RekeyPlanTarget {
  readonly kind: RekeyTargetKind;
  /** Absolute path; must sit directly in the change's directory. */
  readonly path: string;
  /**
   * A required file must open with the old password or the whole change is
   * refused. An optional one (a keystore file no wallet entry names) is
   * re-sealed when it opens with the old password and left exactly as it is
   * when it does not.
   */
  readonly required: boolean;
}

export type PasswordRekeyErrorCode =
  /** A journal from an earlier change is still waiting for an unlock. */
  | "journal_present"
  /** A target outside the directory, with a non-canonical name, or no vault. */
  | "invalid_target"
  /** The vault did not open with the old password. Nothing changed. */
  | "vault_unreadable"
  /** A wallet keystore did not open with the old password. Nothing changed. */
  | "wallet_key_unreadable"
  /** Preparing or checking the re-sealed copies failed. Nothing changed. */
  | "prepare_failed"
  /** An original changed while it was being re-sealed. Nothing changed. */
  | "changed_during_rekey"
  /** Replacing failed and was undone: every original is back. Nothing changed. */
  | "rolled_back"
  /** Replacing failed and could not be undone here: lock, and let the next unlock finish it. */
  | "recovery_pending";

export class PasswordRekeyError extends Error {
  constructor(
    readonly code: PasswordRekeyErrorCode,
    override readonly cause?: unknown,
  ) {
    super(`The master password change stopped (${code}).`);
    this.name = "PasswordRekeyError";
  }
}

export interface RekeyResult {
  /** Files re-sealed under the new password, the vault included. */
  readonly rekeyed: number;
  /** Optional keystore files left as they were (they did not open with the old password). */
  readonly skipped: number;
  /** The change is final, but its kept originals or journal could not be removed yet. */
  readonly cleanupPending: boolean;
}

export interface RekeyFilesInput {
  readonly dir: string;
  readonly targets: ReadonlyArray<RekeyPlanTarget>;
  readonly oldPassword: string;
  readonly newPassword: string;
  /** Test seam: called after each durable step. Throwing there is a failure at that step. */
  readonly afterStep?: MoveStep;
}

interface Prepared {
  readonly kind: RekeyTargetKind;
  readonly name: string;
  readonly codec: RekeyCodec<unknown>;
  /** The opened original, held only until every copy is verified. */
  readonly plain: unknown;
  readonly livePath: string;
  readonly tempPath: string;
  readonly oldSha: string;
  readonly newSha: string;
}

function codecFor(kind: RekeyTargetKind): RekeyCodec<unknown> {
  return (kind === "vault" ? vaultCodec : keystoreCodec) as RekeyCodec<unknown>;
}

function validateTargets(dir: string, targets: ReadonlyArray<RekeyPlanTarget>): void {
  const names = new Set<string>();
  let vaults = 0;
  for (const target of targets) {
    const name = basename(target.path);
    if (resolve(dirname(target.path)) !== dir || !isRekeyableName(target.kind, name) || names.has(name)) {
      throw new PasswordRekeyError("invalid_target");
    }
    names.add(name);
    if (target.kind === "vault") {
      vaults += 1;
      if (!target.required) throw new PasswordRekeyError("invalid_target");
    }
  }
  if (vaults !== 1) throw new PasswordRekeyError("invalid_target");
}

/**
 * Remove `.new` files and journal staging files a crash left behind BEFORE a
 * journal was written. With no journal they were never anything's only copy:
 * every original was still in place. Kept originals (`.old`) are never swept.
 */
function sweepStaleWorkingFiles(dir: string): void {
  for (const name of readdirSync(dir)) {
    const working = REKEY_WORKING_FILE.exec(name);
    const staging = name.startsWith(`${REKEY_JOURNAL_NAME}.`) && name.endsWith(".tmp");
    if ((working !== null && working[3] === "new") || staging) unlinkIfExists(join(dir, name));
  }
}

async function prepare(
  input: RekeyFilesInput,
  dir: string,
  txId: string,
  prepared: Prepared[],
): Promise<number> {
  let skipped = 0;
  for (const target of input.targets) {
    const codec = codecFor(target.kind);
    const name = basename(target.path);
    const raw = readRegularFile(target.path);
    if (raw === null) {
      if (!target.required) {
        skipped += 1;
        continue;
      }
      throw new PasswordRekeyError(target.kind === "vault" ? "vault_unreadable" : "wallet_key_unreadable");
    }
    let plain: unknown;
    try {
      plain = await codec.open(raw, input.oldPassword);
    } catch (cause) {
      if (!target.required) {
        skipped += 1;
        continue;
      }
      throw new PasswordRekeyError(target.kind === "vault" ? "vault_unreadable" : "wallet_key_unreadable", cause);
    }
    const tempPath = join(dir, rekeyTempName(name, txId));
    let sealed: Buffer;
    try {
      sealed = await codec.seal(plain, input.newPassword);
      writeNewFileDurable(tempPath, sealed);
    } catch (cause) {
      codec.wipe(plain);
      throw new PasswordRekeyError("prepare_failed", cause);
    }
    prepared.push({
      kind: target.kind,
      name,
      codec,
      plain,
      livePath: target.path,
      tempPath,
      oldSha: sha256(raw),
      newSha: sha256(sealed),
    });
    await input.afterStep?.(`temp-written:${name}`);
  }
  syncDirectory(dir);
  return skipped;
}

/** Read a `.new` back from disk, open it with the NEW password, and compare. */
async function verify(entry: Prepared, newPassword: string): Promise<void> {
  const back = readRegularFile(entry.tempPath);
  if (back === null || sha256(back) !== entry.newSha) throw new PasswordRekeyError("prepare_failed");
  let reopened: unknown;
  try {
    reopened = await entry.codec.open(back, newPassword);
  } catch (cause) {
    throw new PasswordRekeyError("prepare_failed", cause);
  }
  try {
    if (!entry.codec.same(reopened, entry.plain)) throw new PasswordRekeyError("prepare_failed");
  } finally {
    entry.codec.wipe(reopened);
  }
}

/** Undo a failure in steps 3 and 4, in this process. Always throws. */
async function undo(dir: string, journal: RekeyJournal, cause: unknown): Promise<never> {
  try {
    const targets = inspectTargets(dir, journal);
    if (targets === null || !canGoBack(targets)) throw new Error("not undoable");
    await goBack(dir, journal, targets);
  } catch (undoFailure) {
    throw new PasswordRekeyError("recovery_pending", undoFailure);
  }
  throw new PasswordRekeyError("rolled_back", cause);
}

export async function rekeyFiles(input: RekeyFilesInput): Promise<RekeyResult> {
  const dir = resolve(input.dir);
  validateTargets(dir, input.targets);
  if (readRekeyJournal(dir).kind !== "absent") throw new PasswordRekeyError("journal_present");
  sweepStaleWorkingFiles(dir);

  // ── 1 and 2: prepare and verify, nothing live touched ───────────────────
  const txId = newRekeyTxId();
  const prepared: Prepared[] = [];
  let skipped: number;
  try {
    skipped = await prepare(input, dir, txId, prepared);
    for (const entry of prepared) {
      await verify(entry, input.newPassword);
      await input.afterStep?.(`verified:${entry.name}`);
    }
    for (const entry of prepared) {
      const now = readRegularFile(entry.livePath);
      if (now === null || sha256(now) !== entry.oldSha) throw new PasswordRekeyError("changed_during_rekey");
    }
  } catch (cause) {
    for (const entry of prepared) {
      try {
        unlinkIfExists(entry.tempPath);
      } catch {
        // A `.new` left behind is swept by the next change; the originals are untouched.
      }
    }
    try {
      syncDirectory(dir);
    } catch {
      // Same: nothing live was touched.
    }
    throw cause instanceof PasswordRekeyError ? cause : new PasswordRekeyError("prepare_failed", cause);
  } finally {
    for (const entry of prepared) entry.codec.wipe(entry.plain);
  }

  const journal: RekeyJournal = {
    version: 1,
    txId,
    state: "committing",
    targets: prepared.map((entry) => ({
      kind: entry.kind,
      name: entry.name,
      oldSha256: entry.oldSha,
      newSha256: entry.newSha,
    })),
  };

  // ── 3 and 4: journal, then replace each original ───────────────────────
  try {
    writeRekeyJournal(dir, journal);
    await input.afterStep?.("journal-written");
    for (const entry of prepared) {
      const keptPath = join(dir, rekeyKeptName(entry.name, txId));
      keepCopy(entry.livePath, keptPath);
      syncDirectory(dir);
      await input.afterStep?.(`original-kept:${entry.name}`);
      replaceFile(entry.tempPath, entry.livePath);
      syncDirectory(dir);
      await input.afterStep?.(`renamed:${entry.name}`);
    }
  } catch (cause) {
    return undo(dir, journal, cause);
  }

  // ── 5: the commit point ────────────────────────────────────────────────
  const committed: RekeyJournal = { ...journal, state: "committed" };
  try {
    writeRekeyJournal(dir, committed);
    await input.afterStep?.("committed");
  } catch (cause) {
    // The journal is replaced whole, so it says one state or the other.
    const onDisk = readRekeyJournal(dir);
    const isCommitted =
      onDisk.kind === "valid" && onDisk.journal.txId === txId && onDisk.journal.state === "committed";
    if (!isCommitted) return undo(dir, journal, cause);
  }

  // ── 6: clean up; the change already stands ─────────────────────────────
  let cleanupPending = false;
  try {
    for (const entry of prepared) {
      unlinkIfExists(join(dir, rekeyKeptName(entry.name, txId)));
    }
    syncDirectory(dir);
    await input.afterStep?.("working-files-removed");
    unlinkIfExists(join(dir, REKEY_JOURNAL_NAME));
    syncDirectory(dir);
    await input.afterStep?.("journal-cleared");
  } catch {
    cleanupPending = true;
  }
  return { rekeyed: prepared.length, skipped, cleanupPending };
}
