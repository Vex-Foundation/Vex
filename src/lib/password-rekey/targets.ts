/**
 * Which files a master-password change re-seals.
 *
 *   - the secret vault (required);
 *   - every keystore a wallet entry in `config.json` names, EVM and Solana,
 *     legacy and per-wallet (required: a wallet the user has must open with
 *     the current password, or the change is refused and nothing moves);
 *   - every other keystore-named file in the same directory, such as a legacy
 *     file no entry names any more (optional: re-sealed when it opens with the
 *     current password, left byte for byte as it is when it does not).
 *
 * Never touched: a keystore whose wallet was removed or is being removed
 * (its removal record pins the file's hash), and everything outside the
 * directory: backups, wallet-recovery copies and exported folders keep the
 * password they were made with.
 */

import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isRekeyableName } from "./journal.js";
import type { RekeyPlanTarget } from "./transaction.js";

export interface PlanRekeyTargetsInput {
  readonly vaultPath: string;
  /** The keystore paths the wallet inventory names. */
  readonly walletKeystorePaths: ReadonlyArray<string>;
  /** Keystore file names never to touch (removed or removing wallets). */
  readonly excludedNames?: ReadonlySet<string>;
}

export function planRekeyTargets(input: PlanRekeyTargetsInput): RekeyPlanTarget[] {
  const dir = resolve(dirname(input.vaultPath));
  const excluded = input.excludedNames ?? new Set<string>();
  const targets: RekeyPlanTarget[] = [{ kind: "vault", path: join(dir, basename(input.vaultPath)), required: true }];
  const seen = new Set<string>();
  for (const path of input.walletKeystorePaths) {
    const name = basename(path);
    if (resolve(dirname(path)) !== dir || !isRekeyableName("keystore", name)) {
      throw new Error("A wallet keystore is outside the vault's directory.");
    }
    if (excluded.has(name) || seen.has(name) || !existsSync(path)) continue;
    seen.add(name);
    targets.push({ kind: "keystore", path: join(dir, name), required: true });
  }
  for (const name of readdirSync(dir).sort()) {
    if (!isRekeyableName("keystore", name) || excluded.has(name) || seen.has(name)) continue;
    seen.add(name);
    targets.push({ kind: "keystore", path: join(dir, name), required: false });
  }
  return targets;
}
