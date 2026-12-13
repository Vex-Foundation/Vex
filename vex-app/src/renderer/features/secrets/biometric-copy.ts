/**
 * The words for Unlock with Touch ID (macOS) and Unlock with Windows Hello
 * (Windows), shared by the lock screen and Settings > Vault so the two never
 * drift. Every sentence names the platform's own word for it.
 */

import type { BiometricKind, BiometricNotice, BiometricUnlockStatus } from "@shared/schemas/biometric-unlock.js";

/** "Touch ID" or "Windows Hello"; a status with no kind (not offered) reads as Touch ID. */
export function biometricName(kind: BiometricKind | null): string {
  return kind === "windows_hello" ? "Windows Hello" : "Touch ID";
}

/** The lock screen's retry key's name and the Settings switch's name. */
export function biometricKeyLabel(kind: BiometricKind | null): string {
  return `Unlock with ${biometricName(kind)}`;
}

/**
 * The lock screen's line while a touch can open the vault: the OS prompt
 * opens by itself, so the line says both ways in, as the Mac login does.
 */
export function biometricLockLine(kind: BiometricKind | null): string {
  return `${biometricName(kind)} or enter your password`;
}

/** The same line while the OS prompt is open. */
export function biometricWaitingCopy(kind: BiometricKind | null): string {
  return `Waiting for ${biometricName(kind)}…`;
}

/** The one-time notice after the feature switched itself off. */
export function biometricNoticeCopy(kind: BiometricKind | null, notice: BiometricNotice): string {
  const name = biometricName(kind);
  if (notice === "password_changed") return `Your master password changed. Turn ${name} on again in Settings.`;
  return kind === "windows_hello"
    ? "Your Windows Hello sign-in changed. Turn Windows Hello on again in Settings."
    : "Your fingerprints changed. Turn Touch ID on again in Settings.";
}

/**
 * The lock screen's note under its headline when a touch cannot unlock now,
 * or null when there is nothing to say (off and no notice, or ready).
 */
export function biometricLockNote(status: BiometricUnlockStatus): string | null {
  if (status.notice !== null && !status.enabled) return biometricNoticeCopy(status.kind, status.notice);
  if (!status.offered || !status.enabled) return null;
  const name = biometricName(status.kind);
  switch (status.state) {
    case "needs_password":
      return `${name} is available after you unlock once.`;
    case "paused_attempts":
      return `${name} is paused after 5 tries. Use your master password.`;
    case "paused_error":
      return `${name} could not be used. Use your master password.`;
    case "unavailable":
      return `${name} is not available right now. Use your master password.`;
    case "ready":
    case "off":
      return null;
  }
}

/**
 * The lock screen's quiet tip under Unlock, or null when it has nothing to
 * point at. Shown only where Settings > Vault's switch can be turned on now:
 * offered, off, and the machine able (`available`). Not on Linux or a Mac
 * with no sensor (not offered), not in a dev build without the addon
 * (`needs_installed_app`), not with no finger enrolled, a system lockout or
 * an OS error, and not while a notice already says to turn it on again.
 */
export function biometricLockTip(status: BiometricUnlockStatus): string | null {
  if (!status.offered || status.enabled || status.notice !== null) return null;
  if (status.availability !== "available") return null;
  return `Tip: turn on ${biometricKeyLabel(status.kind)} in Settings > Vault.`;
}

/** A touch that was cancelled or did not match, with tries left. */
export function biometricCancelledCopy(kind: BiometricKind | null): string {
  return `${biometricName(kind)} did not unlock Vex. Try again, or use your master password.`;
}

/** The Settings row's help, by what this machine can do. */
export function biometricSettingsHelp(status: BiometricUnlockStatus): string {
  const name = biometricName(status.kind);
  switch (status.availability) {
    case "needs_installed_app":
      return "Available in the installed app.";
    case "not_enrolled":
      return status.kind === "windows_hello"
        ? "Set up Windows Hello in Windows Settings first."
        : "Add a fingerprint in System Settings > Touch ID & Password first.";
    case "lockout":
      return `${name} is locked by the system. Unlock your computer with its password, then try again.`;
    case "unavailable":
      return `${name} is not available on this computer right now.`;
    case "available":
      return `Open Vex with ${name} instead of typing your master password. Type the password once after each start of Vex. It never leaves this computer.`;
  }
}
