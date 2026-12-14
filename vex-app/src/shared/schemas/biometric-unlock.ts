import { z } from "zod";
import { PASSWORD_MIN_LENGTH } from "./secrets.js";

/**
 * Unlock with Touch ID (macOS) / Windows Hello (Windows): the IPC contract.
 *
 * Nothing here carries a secret back to the renderer. The status is words
 * about what the machine can do and what the person chose; an unlock answers
 * with an outcome. The only secret that ever crosses is the vault password
 * typed into Settings to turn the feature on, renderer to main, once.
 */

export const biometricKindSchema = z.enum(["touch_id", "windows_hello"]);
export type BiometricKind = z.infer<typeof biometricKindSchema>;

/**
 * What this machine and build can do, independent of the person's choice.
 *
 *   available            the hardware is there and enrolled
 *   not_enrolled         the sensor is there, no finger (or Hello) set up
 *   lockout              the OS locked biometrics after failed tries
 *   needs_installed_app  this build has no biometric addon (a dev build
 *                        without a toolchain); the installed app has one
 *   unavailable          anything else the OS reports
 */
export const biometricAvailabilitySchema = z.enum([
  "available",
  "not_enrolled",
  "lockout",
  "needs_installed_app",
  "unavailable",
]);
export type BiometricAvailability = z.infer<typeof biometricAvailabilitySchema>;

/**
 * Where an enabled feature stands for the NEXT unlock.
 *
 *   off               not turned on
 *   ready             a touch can unlock now (the lock screen's primary key)
 *   needs_password    turned on, but the password has not been typed since
 *                     this launch (the restart policy)
 *   paused_attempts   five touches failed or were cancelled; the password
 *                     brings it back
 *   paused_error      the OS reported an error; the password brings it back
 *   unavailable       turned on, but the machine cannot do it right now
 */
export const biometricStateSchema = z.enum([
  "off",
  "ready",
  "needs_password",
  "paused_attempts",
  "paused_error",
  "unavailable",
]);
export type BiometricState = z.infer<typeof biometricStateSchema>;

/**
 * A one-time message main owes the person: the feature switched itself off.
 * `fingerprints_changed` when a finger was added or removed (the sealed
 * secret is invalid by design), `password_changed` when the sealed password
 * no longer opens the vault.
 */
export const biometricNoticeSchema = z.enum(["fingerprints_changed", "password_changed"]);
export type BiometricNotice = z.infer<typeof biometricNoticeSchema>;

export const biometricUnlockStatusSchema = z
  .object({
    /** False on Linux and on hardware with no biometric sensor: show nothing. */
    offered: z.boolean(),
    kind: biometricKindSchema.nullable(),
    availability: biometricAvailabilitySchema,
    enabled: z.boolean(),
    state: biometricStateSchema,
    notice: biometricNoticeSchema.nullable(),
  })
  .strict();
export type BiometricUnlockStatus = z.infer<typeof biometricUnlockStatusSchema>;

export const biometricStatusInputSchema = z.object({}).strict();

export const biometricEnableInputSchema = z
  .object({
    password: z.string().min(PASSWORD_MIN_LENGTH),
  })
  .strict();
export type BiometricEnableInput = z.infer<typeof biometricEnableInputSchema>;

/**
 * `enabled`: on. `cancelled`: the OS prompt was dismissed, still off.
 * `failed`: the OS refused or errored, still off.
 */
export const biometricEnableResultSchema = z
  .object({
    outcome: z.enum(["enabled", "cancelled", "failed"]),
    status: biometricUnlockStatusSchema,
  })
  .strict();
export type BiometricEnableResult = z.infer<typeof biometricEnableResultSchema>;

export const biometricDisableInputSchema = z.object({}).strict();
export const biometricDisableResultSchema = z
  .object({ status: biometricUnlockStatusSchema })
  .strict();
export type BiometricDisableResult = z.infer<typeof biometricDisableResultSchema>;

export const biometricUnlockInputSchema = z.object({}).strict();

/**
 * `unlocked`: the session is open, exactly as after a typed password.
 * `cancelled`: the prompt was dismissed or the touch did not match; try again
 * or type the password. `fallback`: use the password now (the status says
 * why: paused, switched off, unavailable).
 */
export const biometricUnlockResultSchema = z
  .object({
    outcome: z.enum(["unlocked", "cancelled", "fallback"]),
    status: biometricUnlockStatusSchema,
  })
  .strict();
export type BiometricUnlockResult = z.infer<typeof biometricUnlockResultSchema>;

/**
 * The silent Touch ID (macOS): where the lock screen's fingerprint cell is,
 * in the page's CSS pixels from the viewport's top-left (main scales it by the
 * page's zoom). Main puts the system's own glyph there and listens; no
 * system sheet appears.
 */
const cssLength = z.number().finite().min(0).max(100_000);
export const biometricEmbeddedRectSchema = z
  .object({
    x: z.number().finite().min(-100_000).max(100_000),
    y: z.number().finite().min(-100_000).max(100_000),
    width: cssLength.positive(),
    height: cssLength.positive(),
  })
  .strict();
export type BiometricEmbeddedRect = z.infer<typeof biometricEmbeddedRectSchema>;

export const biometricEmbeddedUnlockInputSchema = z.object({ rect: biometricEmbeddedRectSchema }).strict();
export type BiometricEmbeddedUnlockInput = z.infer<typeof biometricEmbeddedUnlockInputSchema>;

/**
 * The unlock's outcomes, plus `sheet`: the glyph cannot be shown here (an
 * older addon, Windows, a view the system refused), so use `unlock`, which
 * shows the system sheet. `cancelled` also answers a cancel of the caller's
 * own (`cancelEmbedded`), which counts as no try.
 */
export const biometricEmbeddedUnlockResultSchema = z
  .object({
    outcome: z.enum(["unlocked", "cancelled", "fallback", "sheet"]),
    status: biometricUnlockStatusSchema,
  })
  .strict();
export type BiometricEmbeddedUnlockResult = z.infer<typeof biometricEmbeddedUnlockResultSchema>;

/**
 * What a silent touch is for: the lock screen's unlock, or "Confirm it's you"
 * (a spending-limits change, `spend-limits.ts`) while the vault is open. A
 * move or a cancel that names one leaves a glyph for the other alone;
 * omitted, it applies to whichever is listening.
 */
export const biometricEmbeddedPurposeSchema = z.enum(["unlock", "reauth"]);
export type BiometricEmbeddedPurpose = z.infer<typeof biometricEmbeddedPurposeSchema>;

/** The cell moved (a resize, a zoom, a layout change): the glyph follows. */
export const biometricEmbeddedMoveInputSchema = z
  .object({ rect: biometricEmbeddedRectSchema, purpose: biometricEmbeddedPurposeSchema.optional() })
  .strict();
export type BiometricEmbeddedMoveInput = z.infer<typeof biometricEmbeddedMoveInputSchema>;

/** Stop listening: the password is about to be used, or the screen went away. */
export const biometricEmbeddedCancelInputSchema = z
  .object({ purpose: biometricEmbeddedPurposeSchema.optional() })
  .strict();
export type BiometricEmbeddedCancelInput = z.infer<typeof biometricEmbeddedCancelInputSchema>;
export const biometricEmbeddedAckSchema = z.object({}).strict();
export type BiometricEmbeddedAck = z.infer<typeof biometricEmbeddedAckSchema>;
