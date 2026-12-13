import { z } from "zod";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./secrets.js";
import { PASSWORD_CREATE_MIN } from "./wizard.js";
import { RECOVERY_CODE_PATTERN } from "../vault-recovery-code.js";

/**
 * The vault recovery code: the IPC contract (`main/secrets/recovery`).
 *
 * What crosses, and which way:
 *   - `status`: whether a code is set up, and whether one stopped working.
 *     No key, no date, nothing about the code.
 *   - `create`: the typed master password goes in; the new code comes back
 *     ONCE, for the person to write down. Main keeps only a public key and
 *     the password sealed to it, never the code.
 *   - `recover`: the typed code goes in, from the lock screen; an outcome
 *     comes back. The password it opens never leaves main.
 *   - `setNewPassword`: the new master password goes in, after a recovery.
 * Every refusal is a result code and a plain sentence.
 */

/** The longest input main reads as a code (a pasted code with spaces and dashes fits easily). */
export const RECOVERY_CODE_INPUT_MAX = 200;

export const vaultRecoveryStatusInputSchema = z.object({}).strict();

/**
 * `configured`: a code is set up and opens the vault today.
 * `lapsed`: a code was set up, but a password change could not seal the new
 * password to it, so it was removed and a new one must be made. Never both.
 */
export const vaultRecoveryStatusSchema = z
  .object({
    configured: z.boolean(),
    lapsed: z.boolean(),
  })
  .strict();
export type VaultRecoveryStatus = z.infer<typeof vaultRecoveryStatusSchema>;

export const vaultRecoveryCreateInputSchema = z
  .object({
    password: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
  })
  .strict();
export type VaultRecoveryCreateInput = z.infer<typeof vaultRecoveryCreateInputSchema>;

/** The new code, shown once. Any earlier code stopped working when this one was made. */
export const vaultRecoveryCreateResultSchema = z
  .object({
    code: z.string().regex(RECOVERY_CODE_PATTERN),
  })
  .strict();
export type VaultRecoveryCreateResult = z.infer<typeof vaultRecoveryCreateResultSchema>;

export const vaultRecoveryRecoverInputSchema = z
  .object({
    code: z.string().min(1).max(RECOVERY_CODE_INPUT_MAX),
  })
  .strict();
export type VaultRecoveryRecoverInput = z.infer<typeof vaultRecoveryRecoverInputSchema>;

/**
 * The vault is open, held: nothing can sign and the person must choose a new
 * master password before Vex goes on.
 */
export const vaultRecoveryRecoverResultSchema = z
  .object({
    mustSetNewPassword: z.literal(true),
  })
  .strict();
export type VaultRecoveryRecoverResult = z.infer<typeof vaultRecoveryRecoverResultSchema>;

/** The creation floor, as setup and Change password enforce it. */
export const vaultRecoverySetNewPasswordInputSchema = z
  .object({
    newPassword: z.string().min(PASSWORD_CREATE_MIN).max(PASSWORD_MAX_LENGTH),
  })
  .strict();
export type VaultRecoverySetNewPasswordInput = z.infer<typeof vaultRecoverySetNewPasswordInputSchema>;

export const vaultRecoverySetNewPasswordResultSchema = z
  .object({ changed: z.literal(true) })
  .strict();
export type VaultRecoverySetNewPasswordResult = z.infer<typeof vaultRecoverySetNewPasswordResultSchema>;
