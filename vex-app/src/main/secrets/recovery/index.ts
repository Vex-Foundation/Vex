/**
 * The vault recovery code, wired to the real process: the config folder, the
 * vault, the session, the unlock throttle and the audit log. `service.ts`
 * holds the logic and its guarantees, `crypto.ts` the sealing.
 *
 * THE API FOR OTHER VAULT FLOWS
 *   - `resealVaultRecovery(newPassword)`: call after a password change has
 *     committed, beside `replaceBiometricSecret`. Seals the new password to
 *     the code's public key (no code needed); on failure the code lapses
 *     (the record no longer holds any password) and Settings says so.
 *   - `clearVaultRecovery()`: "set up a new vault" deletes the record.
 * Neither throws; a failure is logged without a secret.
 */

import path from "node:path";
import { LocalSecretVaultError, verifySecretVaultPassword } from "@vex-lib/local-secret-vault.js";
import type { Result } from "@shared/ipc/result.js";
import type {
  VaultRecoveryCreateResult,
  VaultRecoveryRecoverResult,
  VaultRecoveryStatus,
} from "@shared/schemas/vault-recovery.js";
import { CONFIG_DIR, SECRETS_VAULT_FILE } from "../../paths/config-dir.js";
import { log } from "../../logger/index.js";
import { recordAuditAfterCommit } from "../../audit-log/record-after-commit.js";
import {
  isRecoveryHoldActive,
  isSecretSessionUnlocked,
  requireUnlockedMasterPassword,
  unlockSecretSessionForRecovery,
} from "../session.js";
import { checkUnlockAllowed, recordUnlockFailure, recordUnlockSuccess } from "../unlock-throttle.js";
import { createVaultRecoveryService, type VaultRecoveryService } from "./service.js";

/** Beside Touch ID's `biometric-unlock.json`. Resolved when first used, not at import. */
export function vaultRecoveryFile(): string {
  return path.join(CONFIG_DIR, "vault-recovery.json");
}

let instance: VaultRecoveryService | null = null;

function service(): VaultRecoveryService {
  if (instance !== null) return instance;
  instance = createVaultRecoveryService({
    recordFile: vaultRecoveryFile(),
    isSessionUnlocked: isSecretSessionUnlocked,
    isRecoveryHoldActive,
    sessionPassword: () => {
      const held = requireUnlockedMasterPassword();
      return held.ok ? held.data : null;
    },
    verifyPassword: (password) => verifySecretVaultPassword(password, { filePath: SECRETS_VAULT_FILE }),
    isWrongPassword: (cause) => cause instanceof LocalSecretVaultError && cause.code === "invalid_password",
    unlockForRecovery: unlockSecretSessionForRecovery,
    throttle: { check: checkUnlockAllowed, failure: recordUnlockFailure, success: recordUnlockSuccess },
    audit: (event) => {
      recordAuditAfterCommit(
        event === "created"
          ? { entityType: "recovery_code", entityId: "vault", action: "created", actor: "user" }
          : { entityType: "vault", entityId: "vault", action: "opened_with_recovery_code", actor: "user" },
      );
    },
    warn: (message) => log.warn(message),
  });
  return instance;
}

export function getVaultRecoveryStatus(): Promise<VaultRecoveryStatus> {
  return service().status();
}

export function createVaultRecoveryCode(password: string): Promise<Result<VaultRecoveryCreateResult>> {
  return service().create(password);
}

export function recoverVaultWithCode(code: string): Promise<Result<VaultRecoveryRecoverResult>> {
  return service().recover(code);
}

async function quietly(label: string, task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch (cause) {
    log.warn(`[vault-recovery] ${label} failed`, cause instanceof Error ? cause.name : "unknown");
  }
}

export function resealVaultRecovery(newPassword: string): Promise<void> {
  return quietly("reseal", () => service().reseal(newPassword));
}

export function clearVaultRecovery(): Promise<void> {
  return quietly("clear", () => service().clear());
}
