/**
 * Settings > Vault > Change password: the master password that seals the
 * secret vault AND every wallet keystore is replaced, and every one of those
 * files is re-sealed under it, crash-safely.
 *
 * ORDER (each step refuses with nothing changed):
 *
 *   1. The unlock throttle, then the session must be unlocked.
 *   2. The current password is verified against the vault file, under the
 *      SAME throttle as unlock: a wrong one advances it, a right one resets it.
 *   3. Nothing may be able to sign, checked twice over:
 *        - before the wallet lock: no transaction or protected operation in
 *          flight (`criticalOpInFlight`, the gate the Lock button uses);
 *        - under the wallet lock (no wallet create, import, restore, export
 *          or removal can run): the signing lock is TAKEN
 *          (`tryAcquireSigningLock`), which refuses when any tracked signing
 *          is in flight (agent mutating tools, Lighter leverage, key
 *          registration, fee authorization, pools launch) and refuses every
 *          new one until the change ends; then the database must show no
 *          running mission, no live runner lease (a chat or mission turn), no
 *          armed mission (`paused_wake`) and no approval waiting, failing
 *          closed when it cannot be asked; and no wallet may be mid-removal.
 *   4. The session's password-change window opens: the keystore password
 *      provider answers `null` and `requireUnlockedMasterPassword` refuses, so
 *      no key is decrypted and no vault read or write starts against a half
 *      re-sealed set of files (the chokepoint every signer already passes).
 *   5. The files are re-sealed by `@vex-lib/password-rekey` under the vault's
 *      own file queue (journal, verification and recovery are described there).
 *   6. On success the session holds the new password and stays unlocked; the
 *      derived-key cache is dropped; Touch ID / Windows Hello and the vault
 *      recovery code are sealed again with the new password; an audit row
 *      "Password changed" is written, carrying no secret.
 *
 * THE RECOVERED CHANGE (`changeMasterPasswordAfterRecovery`). After the lock
 * screen opened the vault with the recovery code, the session is held
 * (`session.ts`, RECOVERY HOLD) and the person chooses a new password. The
 * current password then comes from the session, not from a field: step 2 is
 * skipped (there is nothing typed to verify, and nothing to throttle), and
 * every other step runs as above. One difference in step 3: a waiting
 * approval or an armed mission does not refuse it. The hold shut the signing
 * chokepoint before the session opened, so neither can sign until the new
 * password is in place, and the person cannot answer an approval from the
 * screen that asks for the password. Running work, signing in flight, a
 * protected operation and a wallet removal still refuse. The hold ends after
 * the re-seal, once the new password is the session's own.
 *
 * Studio, the Go bridge and the terminal host hold no copy of the master
 * password (they receive the config directory, never a secret), so nothing
 * else needs the new one: every key read goes through the session.
 *
 * Neither password is logged, stored, or returned. The renderer receives a
 * result code and a plain sentence only.
 */

import { basename, dirname } from "node:path";
import { LocalSecretVaultError, verifySecretVaultPassword } from "@vex-lib/local-secret-vault.js";
import { withSecretVaultFileLock } from "@vex-lib/local-secret-vault/lifecycle.js";
import { PasswordRekeyError, planRekeyTargets, rekeyFiles, type RekeyResult } from "@vex-lib/password-rekey.js";
import { listWalletRemovalRecords } from "@vex-lib/wallet-removal.js";
import { derivePath, listWallets } from "@tools/wallet/inventory.js";
import { tryAcquireSigningLock } from "@vex-agent/engine/core/in-flight-signing.js";
import { err, ok, type Result, type VexError } from "@shared/ipc/result.js";
import type { SecretsChangePasswordInput, SecretsChangePasswordResult } from "@shared/schemas/secrets.js";
import { SECRETS_VAULT_FILE } from "../paths/config-dir.js";
import { withWalletLock } from "../onboarding/wallet-mutex.js";
import { criticalOpInFlight } from "../updates/critical-ops.js";
import { passwordChangeAgentWork, type PasswordChangeAgentWork } from "../database/mission-runs-db.js";
import { recordAuditAfterCommit } from "../audit-log/record-after-commit.js";
import { log } from "../logger/index.js";
import { checkUnlockAllowed, recordUnlockFailure, recordUnlockSuccess } from "./unlock-throttle.js";
import { replaceBiometricSecret } from "./biometric/index.js";
import { resealVaultRecovery } from "./recovery/index.js";
import {
  getSecretSessionStatus,
  lockSecretSession,
  openPasswordChangeWindow,
  recoveryHeldPassword,
  releaseRecoveryHold,
} from "./session.js";

/** The sentences the person reads. Plain, no secret, no path. */
export const PASSWORD_CHANGE_COPY = {
  signing: "A transaction or protected operation is still in progress. Wait for it to finish, then change the password.",
  running: "Vex is working on a chat or a mission. Wait for it to finish, then change the password.",
  armed: "A mission is set to wake up and run. Stop it, then change the password.",
  approval: "An approval is waiting for your answer. Approve or reject it, then change the password.",
  unverifiable: "Vex could not check for running work. Try again in a moment.",
  removing: "A wallet is being removed. Wait for it to finish, then change the password.",
  already: "A password change is already running.",
  locked: "Unlock Vex before changing the password.",
  same: "The new password must be different from the current one.",
  wrong: "The current password is incorrect.",
  walletKey: "A wallet key does not open with the current password. Nothing changed.",
  pending: "An earlier password change is still being finished. Lock Vex and unlock it, then try again.",
  nothingChanged: "The password could not be changed. Nothing changed.",
  lockedToFinish:
    "The password change could not finish, so Vex locked. Unlock with your new or your current password: Vex finishes or undoes the change then, and nothing is lost.",
  notRecovered: "Vex was not opened with a recovery code. Use Change password in Settings instead.",
} as const;

/** Agent work that does not hold back the recovered change (the hold already stops it signing). */
const HELD_WORK_ALLOWED: ReadonlySet<PasswordChangeAgentWork> = new Set<PasswordChangeAgentWork>(["armed", "approval"]);

interface ChangeRequest {
  readonly currentPassword: string;
  readonly newPassword: string;
  /** The current password came from the recovery hold, not from a field. */
  readonly recovered: boolean;
}

const AGENT_WORK_COPY: Readonly<Record<Exclude<PasswordChangeAgentWork, "none">, string>> = {
  running: PASSWORD_CHANGE_COPY.running,
  armed: PASSWORD_CHANGE_COPY.armed,
  approval: PASSWORD_CHANGE_COPY.approval,
  unverifiable: PASSWORD_CHANGE_COPY.unverifiable,
};

function failure(
  correlationId: string,
  code: VexError["code"],
  message: string,
  retryable: boolean,
  extra: { readonly retryAfterMs?: number } = {},
): Result<never> {
  return err({
    code,
    domain: "wallet",
    message,
    retryable,
    userActionable: true,
    redacted: true,
    correlationId,
    ...extra,
  });
}

function formatRetryAfter(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.ceil(seconds / 60)}m`;
}

/** The keystores to re-seal, and the ones to leave as they are (removed or being removed wallets). */
function walletPlanInputs(): { readonly paths: string[]; readonly excluded: Set<string>; readonly removing: boolean } {
  const records = listWalletRemovalRecords();
  const excluded = new Set<string>();
  for (const record of records) excluded.add(basename(derivePath(record.family, record.entry)));
  const paths: string[] = [];
  for (const family of ["evm", "solana"] as const) {
    for (const entry of listWallets(family)) paths.push(derivePath(family, entry));
  }
  return { paths, excluded, removing: records.some((record) => record.state === "removing") };
}

/** Maps a stopped re-seal to the person's sentence; locks the session when the files need the next unlock. */
async function rekeyFailure(cause: unknown, correlationId: string): Promise<Result<never>> {
  const code = cause instanceof PasswordRekeyError ? cause.code : "unexpected";
  log.warn(`[secrets:changePassword] stopped code=${code} correlationId=${correlationId}`);
  switch (code) {
    case "wallet_key_unreadable":
      return failure(correlationId, "secrets.change_failed", PASSWORD_CHANGE_COPY.walletKey, false);
    case "journal_present":
      return failure(correlationId, "secrets.change_failed", PASSWORD_CHANGE_COPY.pending, false);
    case "invalid_target":
    case "vault_unreadable":
    case "prepare_failed":
    case "changed_during_rekey":
    case "rolled_back":
      return failure(correlationId, "secrets.change_failed", PASSWORD_CHANGE_COPY.nothingChanged, true);
    default:
      // `recovery_pending`, or anything unforeseen after the journal: the
      // files may be part way. Lock so the next unlock finishes or undoes it
      // with whichever password is typed (`recoverInterruptedRekey`).
      await lockSecretSession();
      return failure(correlationId, "secrets.change_failed", PASSWORD_CHANGE_COPY.lockedToFinish, false);
  }
}

async function underLocks(
  input: ChangeRequest,
  correlationId: string,
): Promise<Result<SecretsChangePasswordResult>> {
  const releaseSigning = tryAcquireSigningLock();
  if (releaseSigning === null) {
    return failure(correlationId, "secrets.change_busy", PASSWORD_CHANGE_COPY.signing, true);
  }
  try {
    const work = await passwordChangeAgentWork();
    if (work !== "none" && !(input.recovered && HELD_WORK_ALLOWED.has(work))) {
      return failure(correlationId, "secrets.change_busy", AGENT_WORK_COPY[work], true);
    }

    let plan: ReturnType<typeof walletPlanInputs>;
    try {
      plan = walletPlanInputs();
    } catch (cause) {
      return rekeyFailure(new PasswordRekeyError("invalid_target", cause), correlationId);
    }
    if (plan.removing) return failure(correlationId, "secrets.change_busy", PASSWORD_CHANGE_COPY.removing, true);

    const window = openPasswordChangeWindow();
    if (window === null) {
      return getSecretSessionStatus().unlocked
        ? failure(correlationId, "secrets.change_busy", PASSWORD_CHANGE_COPY.already, true)
        : failure(correlationId, "wallet.keystore_locked", PASSWORD_CHANGE_COPY.locked, false);
    }
    let result: RekeyResult;
    try {
      const targets = planRekeyTargets({
        vaultPath: SECRETS_VAULT_FILE,
        walletKeystorePaths: plan.paths,
        excludedNames: plan.excluded,
      });
      result = await withSecretVaultFileLock({ filePath: SECRETS_VAULT_FILE }, () =>
        rekeyFiles({
          dir: dirname(SECRETS_VAULT_FILE),
          targets,
          oldPassword: input.currentPassword,
          newPassword: input.newPassword,
        }),
      );
    } catch (cause) {
      window.close();
      return rekeyFailure(cause, correlationId);
    }
    const stillUnlocked = window.adopt(input.newPassword);
    // Touch ID / Windows Hello sealed the old password: seal the new one, or
    // switch the feature off with its notice. Never throws.
    await replaceBiometricSecret(input.newPassword);
    // The recovery code sealed the old password: seal the new one to the
    // code's public key, or let the code lapse. Never throws.
    await resealVaultRecovery(input.newPassword);
    if (input.recovered) releaseRecoveryHold();
    recordAuditAfterCommit({ entityType: "vault_password", entityId: "vault", action: "changed", actor: "user" });
    log.info(
      `[secrets:changePassword] ok=true recovered=${String(input.recovered)} rekeyed=${String(result.rekeyed)} skipped=${String(result.skipped)} cleanupPending=${String(result.cleanupPending)} unlocked=${String(stillUnlocked)} correlationId=${correlationId}`,
    );
    return ok({ changed: true });
  } finally {
    releaseSigning();
  }
}

/** One change at a time: a second request joins nothing and is refused. */
let changeInFlight = false;

export async function changeMasterPassword(
  input: SecretsChangePasswordInput,
  correlationId: string,
): Promise<Result<SecretsChangePasswordResult>> {
  const gate = checkUnlockAllowed();
  if (!gate.allowed) {
    return failure(
      correlationId,
      "secrets.unlock_throttled",
      `Too many failed attempts. Try again in ${formatRetryAfter(gate.retryAfterMs)}.`,
      true,
      { retryAfterMs: gate.retryAfterMs },
    );
  }
  if (!getSecretSessionStatus().unlocked) {
    return failure(correlationId, "wallet.keystore_locked", PASSWORD_CHANGE_COPY.locked, false);
  }
  if (changeInFlight) return failure(correlationId, "secrets.change_busy", PASSWORD_CHANGE_COPY.already, true);
  changeInFlight = true;
  try {
    try {
      await verifySecretVaultPassword(input.currentPassword, { filePath: SECRETS_VAULT_FILE });
    } catch (cause) {
      if (cause instanceof LocalSecretVaultError && cause.code === "invalid_password") {
        recordUnlockFailure();
        log.warn(`[secrets:changePassword] invalid current password correlationId=${correlationId}`);
        return failure(correlationId, "wallet.password_invalid", PASSWORD_CHANGE_COPY.wrong, true);
      }
      log.warn(`[secrets:changePassword] verify failed correlationId=${correlationId}`);
      return failure(correlationId, "secrets.change_failed", PASSWORD_CHANGE_COPY.nothingChanged, true);
    }
    recordUnlockSuccess();
    if (input.newPassword === input.currentPassword) {
      return failure(correlationId, "validation.invalid_input", PASSWORD_CHANGE_COPY.same, false);
    }
    if (criticalOpInFlight()) {
      return failure(correlationId, "secrets.change_busy", PASSWORD_CHANGE_COPY.signing, true);
    }
    return await withWalletLock(() =>
      underLocks({ currentPassword: input.currentPassword, newPassword: input.newPassword, recovered: false }, correlationId),
    );
  } finally {
    changeInFlight = false;
  }
}

/**
 * The recovered change: the new password after the recovery code opened the
 * vault. Refused unless the session is held for it. The current password is
 * the one the session holds; everything after the typed check runs as in
 * {@link changeMasterPassword}.
 */
export async function changeMasterPasswordAfterRecovery(
  newPassword: string,
  correlationId: string,
): Promise<Result<SecretsChangePasswordResult>> {
  const held = recoveryHeldPassword();
  if (held === null || !getSecretSessionStatus().unlocked) {
    return failure(correlationId, "permissions.denied", PASSWORD_CHANGE_COPY.notRecovered, false);
  }
  if (changeInFlight) return failure(correlationId, "secrets.change_busy", PASSWORD_CHANGE_COPY.already, true);
  changeInFlight = true;
  try {
    if (newPassword === held) {
      return failure(correlationId, "validation.invalid_input", PASSWORD_CHANGE_COPY.same, false);
    }
    if (criticalOpInFlight()) {
      return failure(correlationId, "secrets.change_busy", PASSWORD_CHANGE_COPY.signing, true);
    }
    return await withWalletLock(() =>
      underLocks({ currentPassword: held, newPassword, recovered: true }, correlationId),
    );
  } finally {
    changeInFlight = false;
  }
}

export function __resetPasswordChangeForTests(): void {
  changeInFlight = false;
}
