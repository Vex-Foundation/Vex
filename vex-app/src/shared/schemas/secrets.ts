import { z } from "zod";
import { PASSWORD_CREATE_MIN } from "./wizard.js";

/**
 * Shared lower bound for master-password length. Single source of truth for
 * the renderer's client-side check and the boundary Zod schema below.
 */
export const PASSWORD_MIN_LENGTH = 8;

export const secretsStatusSchema = z
  .object({
    vaultConfigured: z.boolean(),
    unlocked: z.boolean(),
  })
  .strict();

export type SecretsStatus = z.infer<typeof secretsStatusSchema>;

export const secretsUnlockInputSchema = z
  .object({
    password: z.string().min(PASSWORD_MIN_LENGTH),
  })
  .strict();

export type SecretsUnlockInput = z.infer<typeof secretsUnlockInputSchema>;

export const secretsUnlockResultSchema = z
  .object({
    unlocked: z.literal(true),
  })
  .strict();

export type SecretsUnlockResult = z.infer<typeof secretsUnlockResultSchema>;

/**
 * Lock IPC contract — explicit lockdown trigger (settings button, mission
 * cancel, etc.). Input is empty; output confirms the in-process scrub ran.
 */
export const secretsLockInputSchema = z.object({}).strict();
export type SecretsLockInput = z.infer<typeof secretsLockInputSchema>;

export const secretsLockResultSchema = z
  .object({
    locked: z.literal(true),
  })
  .strict();

export type SecretsLockResult = z.infer<typeof secretsLockResultSchema>;

export const resetToFreshVaultInputSchema = z
  .object({ confirm: z.literal(true) })
  .strict();
export type ResetToFreshVaultInput = z.infer<typeof resetToFreshVaultInputSchema>;

export const resetToFreshVaultResultSchema = z
  .object({ scheduled: z.literal(true) })
  .strict();
export type ResetToFreshVaultResult = z.infer<typeof resetToFreshVaultResultSchema>;

/**
 * Change the master password (Settings > Vault). Strict: the current
 * password under the re-entry floor, the new one under the CREATION floor
 * (`PASSWORD_CREATE_MIN`, the same floor setup enforces in main). The
 * confirm field and the strength score stay renderer-side, as in setup.
 * Neither value is ever logged, stored or echoed back: the result carries
 * only that the change happened.
 */
export const PASSWORD_MAX_LENGTH = 1024;

export const secretsChangePasswordInputSchema = z
  .object({
    currentPassword: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
    newPassword: z.string().min(PASSWORD_CREATE_MIN).max(PASSWORD_MAX_LENGTH),
  })
  .strict();
export type SecretsChangePasswordInput = z.infer<typeof secretsChangePasswordInputSchema>;

export const secretsChangePasswordResultSchema = z
  .object({ changed: z.literal(true) })
  .strict();
export type SecretsChangePasswordResult = z.infer<typeof secretsChangePasswordResultSchema>;
