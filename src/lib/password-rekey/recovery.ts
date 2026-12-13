/**
 * Finish or undo an interrupted master-password change, at the next unlock,
 * BEFORE the vault is opened.
 *
 * With no journal there is nothing to do. With one, each file's live hash
 * says whether it holds the original or the re-sealed bytes, and where the
 * other version is (`apply.ts`). Then:
 *
 *   - `committed`: the change was final. The kept originals and the journal
 *     are removed; only the new password opens the vault afterwards.
 *   - `committing`: the typed password decides. It is tried on the vault's
 *     RE-SEALED version first: if it opens, every file goes forward to the
 *     new password. If not, it is tried on the vault's ORIGINAL version: if
 *     that opens, every file goes back to the old password. Either way every
 *     file ends under the password just typed, and the unlock goes on.
 *   - A password that opens neither changes nothing (`wrong_password`; the
 *     unlock throttle counts it like any wrong password).
 *   - A file that is missing, or is neither of its two versions, stops
 *     recovery before anything moves (`unsafe`): nothing is deleted.
 *
 * Every move is crash-safe on its own, so a crash during recovery is
 * recovered the same way at the following unlock. The kept copies are
 * checked by hash before they are used; the vault is the only file opened.
 */

import { resolve } from "node:path";
import { LocalSecretVaultError } from "../local-secret-vault/status.js";
import { canGoBack, canGoForward, goBack, goForward, inspectTargets, type MoveStep } from "./apply.js";
import { vaultCodec } from "./codecs.js";
import { readRekeyJournal } from "./journal.js";

export type RekeyRecovery =
  /** No journal: nothing was interrupted. */
  | { readonly kind: "none" }
  /** The change was completed: every file now opens with the new password. */
  | { readonly kind: "finished" }
  /** The change was undone: every file opens with the old password again. */
  | { readonly kind: "undone" }
  /** The password opens neither version of the vault. Nothing moved. */
  | { readonly kind: "wrong_password" }
  /** The files are not in a state this change produced. Nothing moved. */
  | { readonly kind: "unsafe" };

export interface RecoverRekeyInput {
  readonly dir: string;
  readonly password: string;
  /** Test seam: called after each durable step of the move. */
  readonly afterStep?: MoveStep;
}

/** `true` when the password opens these vault bytes; rethrows anything but a wrong password. */
async function opensVault(sealed: Buffer, password: string): Promise<boolean> {
  try {
    await vaultCodec.open(sealed, password);
    return true;
  } catch (cause) {
    if (cause instanceof LocalSecretVaultError && cause.code === "invalid_password") return false;
    throw cause;
  }
}

export function hasInterruptedRekey(dir: string): boolean {
  return readRekeyJournal(resolve(dir)).kind !== "absent";
}

export async function recoverInterruptedRekey(input: RecoverRekeyInput): Promise<RekeyRecovery> {
  const dir = resolve(input.dir);
  const read = readRekeyJournal(dir);
  if (read.kind === "absent") return { kind: "none" };
  if (read.kind === "invalid") return { kind: "unsafe" };
  const journal = read.journal;
  const targets = inspectTargets(dir, journal);
  if (targets === null) return { kind: "unsafe" };

  if (journal.state === "committed") {
    if (!targets.every((target) => target.live === "new")) return { kind: "unsafe" };
    await goForward(dir, journal, targets, input.afterStep);
    return { kind: "finished" };
  }

  const vault = targets.find((target) => target.target.kind === "vault");
  if (vault === undefined) return { kind: "unsafe" };
  const forward = canGoForward(targets);
  const back = canGoBack(targets);
  if (!forward && !back) return { kind: "unsafe" };

  if (forward && vault.sealedNew !== null && (await opensVault(vault.sealedNew, input.password))) {
    await goForward(dir, journal, targets, input.afterStep);
    return { kind: "finished" };
  }
  if (back && vault.sealedOld !== null && (await opensVault(vault.sealedOld, input.password))) {
    await goBack(dir, journal, targets, input.afterStep);
    return { kind: "undone" };
  }
  return { kind: "wrong_password" };
}
