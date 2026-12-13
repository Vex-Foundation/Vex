/**
 * Durable file steps for the master-password change.
 *
 * Every step here either lands whole on disk or not at all, and is flushed
 * before the next one starts: a new file is written to a name nobody else
 * uses, flushed, and only then renamed; a rename is followed by a flush of
 * the directory, so a power cut cannot undo it. Reads refuse links and
 * anything that is not a regular file (`readPrivateFile`, shared with the
 * wallet-removal flow).
 */

import { createHash } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  linkSync,
  openSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { readPrivateFile, syncPrivateDirectory } from "../../tools/wallet/lifecycle.js";

/** A vault holds small API secrets (its own ceiling is 10 MiB of ciphertext). */
export const MAX_REKEY_FILE_BYTES = 16 * 1024 * 1024;

export function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function errnoCode(cause: unknown): string | null {
  if (typeof cause !== "object" || cause === null || !("code" in cause)) return null;
  const code = (cause as { code: unknown }).code;
  return typeof code === "string" ? code : null;
}

/** The bytes of a regular, unlinked file; `null` when it does not exist. */
export function readRegularFile(path: string): Buffer | null {
  try {
    return readPrivateFile(path, MAX_REKEY_FILE_BYTES);
  } catch (cause) {
    if (errnoCode(cause) === "ENOENT") return null;
    throw cause;
  }
}

/** Flush a directory so the renames and unlinks in it survive a power cut. */
export function syncDirectory(dir: string): void {
  syncPrivateDirectory(dir);
}

/**
 * Write `bytes` to a NEW file (it must not exist), owner-only, and flush it
 * before returning. A failure removes the partial file.
 */
export function writeNewFileDurable(path: string, bytes: Buffer): void {
  const fd = openSync(path, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch (cause) {
    unlinkIfExists(path);
    throw cause;
  }
}

/** Remove a file if it is there. Any failure other than "not there" throws. */
export function unlinkIfExists(path: string): void {
  try {
    unlinkSync(path);
  } catch (cause) {
    if (errnoCode(cause) !== "ENOENT") throw cause;
  }
}

/**
 * Keep a second name for `source`'s current bytes at `target` (which must
 * not exist yet). A hard link costs nothing and is atomic; where links are
 * refused (some file systems), a flushed copy stands in. Callers check the
 * kept bytes by hash before they ever rely on them.
 */
export function keepCopy(source: string, target: string): void {
  if (existsSync(target)) throw new Error("A kept copy already exists.");
  try {
    linkSync(source, target);
    return;
  } catch (cause) {
    if (errnoCode(cause) === "EEXIST") throw cause;
  }
  try {
    copyFileSync(source, target);
    const fd = openSync(target, "r+");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch (cause) {
    unlinkIfExists(target);
    throw cause;
  }
}

/** Atomically put `source` at `target`, replacing it. */
export function replaceFile(source: string, target: string): void {
  renameSync(source, target);
}
