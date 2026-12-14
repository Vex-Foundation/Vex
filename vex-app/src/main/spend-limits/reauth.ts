/**
 * Re-authentication for a spending-limits change that widens authority
 * (contract rule 6, `vex-app/docs/SPEND_LIMITS.md`).
 *
 *  - Password: the vault's own KDF (`verifySecretVaultPassword`, which never
 *    rewrites the vault or returns its payload), under the unlock throttle the
 *    lock screen uses, so a renderer cannot use this path to guess faster than
 *    the lock screen allows. Only a WRONG password advances the throttle; an
 *    unreadable vault is not a guess. Modelled on the wallet export.
 *  - Touch: the biometric unlock service opens the sealed password, verifies
 *    it the same way and seals it again. The password never leaves that
 *    service, and the renderer never sees it. With the dialog's fingerprint
 *    cell (`place`) the touch is silent, the system's glyph over the cell;
 *    without one it is the system's sheet.
 *  - One of the two: a password first stops a silent touch for this dialog
 *    that is still listening (`cancelTouch`), so a password and a touch
 *    never both count. The dialog stops it too before it sends the password.
 *
 * FAIL CLOSED: every outcome other than a verified password or touch is a
 * refusal. Nothing here logs or returns the password.
 */

import type { BiometricEmbeddedRect } from "@shared/schemas/biometric-unlock.js";
import type { SpendReauth } from "@shared/schemas/spend-limits.js";
import type { BiometricReauthOutcome } from "../secrets/biometric/service.js";

export type SpendReauthFailure =
  | "wrong_password"
  | "throttled"
  | "vault_not_configured"
  | "vault_unavailable"
  | "biometric_cancelled"
  | "biometric_failed"
  | "biometric_unavailable";

export type SpendReauthOutcome =
  | { readonly ok: true; readonly method: SpendReauth["kind"] }
  | { readonly ok: false; readonly reason: SpendReauthFailure; readonly retryAfterMs?: number };

export interface SpendReauthDeps {
  readonly throttle: {
    readonly check: () => { readonly allowed: true } | { readonly allowed: false; readonly retryAfterMs: number };
    readonly failure: () => void;
    readonly success: () => void;
  };
  /** Throws on a wrong password; the vault's KDF, never a cached key. */
  readonly verifyPassword: (password: string) => Promise<void>;
  readonly isWrongPassword: (cause: unknown) => boolean;
  readonly isVaultMissing: (cause: unknown) => boolean;
  /** The touch: silent over `rect` (the dialog's cell), the sheet when null. */
  readonly reauthenticateWithBiometrics: (rect: BiometricEmbeddedRect | null) => Promise<BiometricReauthOutcome>;
  /** Stops a silent touch for this dialog that is still listening; spends nothing. */
  readonly cancelTouch: () => void;
  readonly warn: (message: string) => void;
}

async function verifyPassword(password: string, deps: SpendReauthDeps): Promise<SpendReauthOutcome> {
  deps.cancelTouch();
  const gate = deps.throttle.check();
  if (!gate.allowed) {
    return { ok: false, reason: "throttled", retryAfterMs: gate.retryAfterMs };
  }
  try {
    await deps.verifyPassword(password);
  } catch (cause) {
    if (deps.isWrongPassword(cause)) {
      deps.throttle.failure();
      const after = deps.throttle.check();
      return after.allowed
        ? { ok: false, reason: "wrong_password" }
        : { ok: false, reason: "wrong_password", retryAfterMs: after.retryAfterMs };
    }
    if (deps.isVaultMissing(cause)) return { ok: false, reason: "vault_not_configured" };
    deps.warn("[spend-limits] the vault password could not be checked");
    return { ok: false, reason: "vault_unavailable" };
  }
  deps.throttle.success();
  return { ok: true, method: "password" };
}

async function verifyBiometric(rect: BiometricEmbeddedRect | null, deps: SpendReauthDeps): Promise<SpendReauthOutcome> {
  let outcome: BiometricReauthOutcome;
  try {
    outcome = await deps.reauthenticateWithBiometrics(rect);
  } catch {
    deps.warn("[spend-limits] the touch could not be asked for");
    return { ok: false, reason: "biometric_unavailable" };
  }
  switch (outcome) {
    case "verified":
      return { ok: true, method: "biometric" };
    case "cancelled":
      return { ok: false, reason: "biometric_cancelled" };
    case "failed":
      return { ok: false, reason: "biometric_failed" };
    default:
      return { ok: false, reason: "biometric_unavailable" };
  }
}

export function verifySpendReauth(reauth: SpendReauth, deps: SpendReauthDeps): Promise<SpendReauthOutcome> {
  return reauth.kind === "password"
    ? verifyPassword(reauth.password, deps)
    : verifyBiometric(reauth.place?.rect ?? null, deps);
}

/**
 * The sentence the renderer may show for a refusal. Never names a code.
 * `biometricName` is "Touch ID" or "Windows Hello".
 */
export function reauthFailureMessage(reason: SpendReauthFailure, biometricName: string): string {
  switch (reason) {
    case "wrong_password":
      return "That password is not right. Your spending limits were not changed.";
    case "throttled":
      return "Too many wrong passwords. Wait a moment, then try again.";
    case "vault_not_configured":
      return "Vex has no vault password yet, so this change cannot be confirmed.";
    case "vault_unavailable":
      return "Vex could not check the password. Your spending limits were not changed.";
    case "biometric_cancelled":
      return `${biometricName} was cancelled. Your spending limits were not changed.`;
    case "biometric_failed":
      return `${biometricName} did not confirm it. Your spending limits were not changed.`;
    case "biometric_unavailable":
      return `${biometricName} is not available right now. Use your password instead.`;
  }
}
