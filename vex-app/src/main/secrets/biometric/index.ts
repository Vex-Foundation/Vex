/**
 * Unlock with Touch ID / Windows Hello, wired to the real process: the addon,
 * Electron's `systemPreferences`, the vault, the session, the unlock throttle
 * and the audit log. `service.ts` holds the logic and its tests.
 *
 * THE API FOR OTHER VAULT FLOWS
 *   - `replaceBiometricSecret(newPassword)`: call after a password change has
 *     committed. On macOS it seals the new password in memory (no prompt); on
 *     Windows it re-enrolls (Windows Hello asks). A failure switches the
 *     feature off with the `password_changed` notice. A no-op when off.
 *   - `clearBiometricSecret()`: forget everything sealed and turn the feature
 *     off without a notice. Used by "set up a new vault"; safe to call when off.
 *   - `noteTypedPasswordUnlock(password)`: the typed-unlock hook (restart
 *     policy, and the seal for the next lock).
 *   - `reauthenticateWithBiometrics()`: a touch to confirm a change that
 *     widens authority (spending limits). Answers an outcome, never the
 *     password; the sealed password is verified and sealed again.
 *   - `reauthenticateWithBiometricsEmbedded(place)`: the same with the
 *     silent glyph over `place` (macOS), the sheet where it cannot be shown.
 *   - `cancelBiometricEmbedded(reason, purpose?)`: stop a silent Touch ID
 *     that is listening, before a typed password unlocks or confirms, so the
 *     two never count at once; the reason goes in the log. With `purpose`,
 *     only a touch for that purpose stops.
 * A lock answers a confirmation still listening (`session_locked`).
 * None of them throws; a failure is logged without the secret.
 */

import path from "node:path";
import { app, systemPreferences } from "electron";
import { LocalSecretVaultError, verifySecretVaultPassword } from "@vex-lib/local-secret-vault.js";
import type { BiometricKind, BiometricUnlockStatus } from "@shared/schemas/biometric-unlock.js";
import { CONFIG_DIR, SECRETS_VAULT_FILE } from "../../paths/config-dir.js";
import { log } from "../../logger/index.js";
import { recordAuditAfterCommit } from "../../audit-log/record-after-commit.js";
import { isSecretSessionUnlocked, onSecretSessionLifecycle, unlockSecretSession } from "../session.js";
import { checkUnlockAllowed, recordUnlockFailure, recordUnlockSuccess } from "../unlock-throttle.js";
import { macBackend, winBackend, type EmbeddedPlace } from "./backend.js";
import { loadBiometricAddon, type EmbeddedRect } from "./native.js";
import {
  createBiometricUnlockService,
  type BackendLoad,
  type BiometricReauthOutcome,
  type BiometricUnlockService,
  type EmbeddedCancelReason,
  type EmbeddedPurpose,
} from "./service.js";

// Resolved when first used, not at import: the secrets IPC imports this module,
// and nothing about the config folder should be read before the feature is.
/** On, which kind, the biometric state's hash and the pending notice. No secret. */
export function biometricSettingsFile(): string {
  return path.join(CONFIG_DIR, "biometric-unlock.json");
}
/** Windows only: the DPAPI-wrapped, Hello-sealed record. Never written on macOS. */
export function biometricWindowsRecordFile(): string {
  return path.join(CONFIG_DIR, "biometric-unlock.win.bin");
}

function platformKind(): BiometricKind | null {
  if (process.platform === "darwin") return "touch_id";
  if (process.platform === "win32") return "windows_hello";
  return null;
}

let backendLoad: BackendLoad | null = null;

function loadBackend(): BackendLoad {
  if (backendLoad !== null) return backendLoad;
  const loaded = loadBiometricAddon({
    platform: process.platform,
    arch: process.arch,
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
  });
  if (!loaded.ok) {
    backendLoad = { ok: false, reason: loaded.reason, kind: platformKind() };
  } else if (loaded.addon.platform === "darwin") {
    backendLoad = { ok: true, backend: macBackend(loaded.addon) };
  } else {
    backendLoad = { ok: true, backend: winBackend(loaded.addon, biometricWindowsRecordFile()) };
  }
  return backendLoad;
}

let instance: BiometricUnlockService | null = null;

function service(): BiometricUnlockService {
  if (instance !== null) return instance;
  instance = createBiometricUnlockService({
    loadBackend,
    // One more signal, from Electron itself: on macOS a Mac that cannot show
    // the Touch ID sheet is not offered a Touch ID unlock.
    canPrompt: () => (process.platform === "darwin" ? systemPreferences.canPromptTouchID() : true),
    settingsFile: biometricSettingsFile(),
    isSessionUnlocked: isSecretSessionUnlocked,
    verifyPassword: (password) => verifySecretVaultPassword(password, { filePath: SECRETS_VAULT_FILE }),
    isWrongPassword: (cause) => cause instanceof LocalSecretVaultError && cause.code === "invalid_password",
    unlockSession: unlockSecretSession,
    throttle: { check: checkUnlockAllowed, failure: recordUnlockFailure, success: recordUnlockSuccess },
    audit: (event) => {
      recordAuditAfterCommit({
        entityType: event.kind,
        entityId: "vault",
        action: event.action,
        actor: event.actor === "user" ? "user" : { service: "vault_unlock" },
        ...(event.reason !== undefined && { details: { reason: event.reason } }),
      });
    },
    info: (message) => log.info(message),
    warn: (message) => log.warn(message),
  });
  // A confirmation's glyph belongs to an open vault: a lock stops it at once.
  const created = instance;
  onSecretSessionLifecycle((state) => {
    if (state === "locked") created.cancelEmbedded("session_locked", "reauth");
  });
  return instance;
}

export function getBiometricUnlockStatus(): Promise<BiometricUnlockStatus> {
  return service().status();
}

export function enableBiometricUnlock(password: string): ReturnType<BiometricUnlockService["enable"]> {
  return service().enable(password);
}

export function disableBiometricUnlock(): Promise<BiometricUnlockStatus> {
  return service().disable();
}

export function unlockWithBiometrics(): ReturnType<BiometricUnlockService["unlock"]> {
  return service().unlock();
}

/** The silent touch (macOS); `null` when no window can host the glyph. */
export function unlockWithBiometricsEmbedded(place: EmbeddedPlace | null): ReturnType<BiometricUnlockService["unlockEmbedded"]> {
  return service().unlockEmbedded(place);
}

/**
 * A touch to confirm a change that widens authority (spending limits). The
 * sheet's wording is the seal's, fixed when the password was sealed: "unlock
 * your vault". The password never leaves the service.
 */
export function reauthenticateWithBiometrics(): Promise<BiometricReauthOutcome> {
  return service().reauthenticate();
}

/**
 * The confirmation with the silent glyph over `place` (macOS); the sheet
 * where it cannot be shown. The password never leaves the service.
 */
export function reauthenticateWithBiometricsEmbedded(
  place: EmbeddedPlace | null,
  cancelMark?: number,
): Promise<BiometricReauthOutcome> {
  return service().reauthenticateEmbedded(place, cancelMark);
}

/**
 * Read as a spending-limits request arrives, before anything is awaited: a
 * stop the renderer sends after it (Confirm with a password, Cancel) then
 * refuses that request's glyph even if it had not started listening yet.
 */
export function biometricReauthCancelMark(): number {
  try {
    return service().reauthCancelMark();
  } catch {
    return -1;
  }
}

export function moveBiometricEmbedded(rect: EmbeddedRect, purpose?: EmbeddedPurpose): void {
  service().moveEmbedded(rect, purpose);
}

/**
 * Stop the silent touch now, saying who stopped it; with `purpose`, only a
 * touch for that. Never throws; spends nothing sealed.
 */
export function cancelBiometricEmbedded(reason: EmbeddedCancelReason, purpose?: EmbeddedPurpose): void {
  try {
    service().cancelEmbedded(reason, purpose);
  } catch (cause) {
    log.warn("[biometric] cancel failed", cause instanceof Error ? cause.name : "unknown");
  }
}

async function quietly(label: string, task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch (cause) {
    log.warn(`[biometric] ${label} failed`, cause instanceof Error ? cause.name : "unknown");
  }
}

export function noteTypedPasswordUnlock(password: string): Promise<void> {
  return quietly("typed-unlock hook", () => service().noteTypedPasswordUnlock(password));
}

export function replaceBiometricSecret(newPassword: string): Promise<void> {
  return quietly("replace", () => service().replaceSecret(newPassword));
}

export function clearBiometricSecret(): Promise<void> {
  return quietly("clear", () => service().clearSecret());
}
