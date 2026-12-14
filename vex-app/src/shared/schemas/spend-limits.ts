/**
 * The Settings "Spending" contract: the person's limits on what Vex may spend
 * on its own in Full access (`vex-app/docs/SPEND_LIMITS.md`).
 *
 * STRICT ON PURPOSE. Every object here crosses the main -> renderer boundary
 * and is re-parsed on both sides. Only the person changes these values, and
 * only through these channels; the agent has no tool or prompt path to them.
 *
 * Main decides whether a change WIDENS authority (raising a limit, turning one
 * off, turning Pause all off) and asks for `reauth` when it does. The renderer
 * may send `reauth` with any change; main uses it only when the change needs
 * it. The password travels to main once and is never echoed back; a touch
 * carries nothing, because main asks the OS itself.
 *
 * The number range is checked in main (`spend.invalid`), not here, so a value
 * out of range gets the typed refusal the renderer explains rather than a
 * generic invalid-input error. A non-finite number is refused by `z.number()`
 * before it reaches main.
 */

import { z } from "zod";
import { biometricEmbeddedRectSchema } from "./biometric-unlock.js";

/** The highest limit a person may set, in US dollars. */
export const SPEND_LIMIT_MAX_USD = 1_000_000;

/** A limit in US dollars: null is off. Range and cents are checked in main. */
const limitInputSchema = z.number().nullable();

/** A stored limit, as main reports it. */
const limitViewSchema = z.number().min(0).max(SPEND_LIMIT_MAX_USD).nullable();

const revisionSchema = z.number().int().min(1);

export const spendLimitsViewSchema = z
  .object({
    /** The most Vex may spend in one action without asking. Null is off. */
    perTradeUsd: limitViewSchema,
    /** The most Vex may spend over the last 24 hours without asking. Null is off. */
    dailyUsd: limitViewSchema,
    /** Pause all: Vex spends nothing on its own; every money action asks first. */
    paused: z.boolean(),
    /** Reserved and committed spend over the rolling 24 hours. */
    usedLast24hUsd: z.number().min(0),
    /** When the person last confirmed the limits; null when never. */
    confirmedAt: z.string().datetime({ offset: true }).nullable(),
    /** Compare-and-set token: every write names the revision it read. */
    revision: revisionSchema,
  })
  .strict();

/**
 * Where "Confirm it's you" listens silently (macOS): its fingerprint cell, in
 * the page's CSS pixels, as the lock screen sends it
 * (`biometricUnlock.unlockEmbedded`). Main finds the window and its zoom from
 * the sender, never from the payload.
 */
export const spendReauthPlaceSchema = z.object({ rect: biometricEmbeddedRectSchema }).strict();

/**
 * How the person proves a widening change. `password` is the vault password,
 * verified in main under the unlock throttle; `biometric` asks main to ask
 * Touch ID or Windows Hello, whose result never leaves main. With a `place`
 * the touch is silent, the system's glyph over that cell and no sheet; with
 * none (or null) it is the system's sheet, as on Windows. Main uses the sheet
 * where the glyph cannot be shown.
 */
export const spendReauthSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("password"),
      password: z.string().min(1).max(1024),
    })
    .strict(),
  z.object({ kind: z.literal("biometric"), place: spendReauthPlaceSchema.nullable().optional() }).strict(),
]);

export const getSpendLimitsInputSchema = z.object({}).strict();

export const updateSpendLimitsInputSchema = z
  .object({
    perTradeUsd: limitInputSchema,
    dailyUsd: limitInputSchema,
    expectedRevision: revisionSchema,
    /** True records the person's confirmation (`confirmedAt`). */
    confirm: z.boolean().optional(),
    reauth: spendReauthSchema.optional(),
  })
  .strict();

export const setSpendPauseInputSchema = z
  .object({
    paused: z.boolean(),
    expectedRevision: revisionSchema,
    reauth: spendReauthSchema.optional(),
  })
  .strict();

export type SpendLimitsView = z.infer<typeof spendLimitsViewSchema>;
export type SpendReauth = z.infer<typeof spendReauthSchema>;
export type SpendReauthPlace = z.infer<typeof spendReauthPlaceSchema>;
export type GetSpendLimitsInput = z.infer<typeof getSpendLimitsInputSchema>;
export type UpdateSpendLimitsInput = z.infer<typeof updateSpendLimitsInputSchema>;
export type SetSpendPauseInput = z.infer<typeof setSpendPauseInputSchema>;

/**
 * Why a limit value is refused, or null when it is acceptable: finite, at
 * least 0, at most {@link SPEND_LIMIT_MAX_USD}, and whole cents. Shared so the
 * renderer's field and main's handler say the same thing; main is the one that
 * enforces it.
 */
export function spendLimitValueIssue(value: number | null): "not_finite" | "negative" | "too_large" | "sub_cent" | null {
  if (value === null) return null;
  if (!Number.isFinite(value)) return "not_finite";
  if (value < 0) return "negative";
  if (value > SPEND_LIMIT_MAX_USD) return "too_large";
  if (Math.round(value * 100) / 100 !== value) return "sub_cent";
  return null;
}
