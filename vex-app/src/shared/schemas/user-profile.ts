/**
 * "Vex setup" user profile — DB-backed personalization (soul singleton),
 * replacing the retired local `persona.md` file mechanism. The agent's own
 * name is always "Vex"; these fields are the USER's own preferences,
 * injected into the system prompt as subordinate style guidance (see
 * `src/vex-agent/engine/prompts/identity.ts`).
 *
 * Read and write schemas. `userProfileSchema` reads
 * (`vex.settings.getUserProfile` output): it keeps only the length checks, so
 * a name stored before the one-line, no-link rule never breaks a read (the
 * prompt drops such a name, see `identity.ts`). `userProfileWriteSchema`
 * holds the write rules: the display name must also be one plain line with
 * no link, and the time zone must be one `Intl` knows.
 * `userProfilePatchSchema`, its strict partial, is the
 * `vex.settings.setUserProfile` input: an absent field keeps its stored
 * value, and a `null` field (or, for `characteristics`, an empty array)
 * clears it.
 *
 * The name and zone rules mirror `src/vex-agent/profile/rules.ts`, which
 * shared code may not import (process-boundary gate); a parity test in
 * `main/ipc/__tests__/user-profile-rule-parity.test.ts` keeps them in step.
 *
 * `stylePreset`/`characteristics`/`riskAppetite` (043) are advisory-only —
 * they NEVER affect approvals, permissions, or any other safety/execution
 * behavior. Each is enum-constrained here (the canonical enforcement point);
 * the DB layer (`src/vex-agent/db/repos/soul.ts`) stays string-loose and the
 * prompt renderer (`identity.ts`) defensively skips unknown tokens.
 *
 * The three new fields are `.optional()` (NOT `z.default()`): a zod
 * `.default()` removes `undefined` from this schema's INFERRED `UserProfile`
 * type, which would make the field required everywhere `UserProfile` is used
 * — including the CURRENT `VexSetupDialog`/`SidebarProfile` read+write call
 * sites and their locked tests, which only construct 3-field objects. Marking
 * the fields `.optional()` keeps that single `UserProfile` type valid for
 * both the old 3-field shape and the new 6-field one; the IPC `setUserProfile`
 * handler (`main/ipc/settings.ts`) is the one place that coalesces an omitted
 * field to its concrete "unset" value (`null` / `[]`) before the full-set
 * repo write.
 */

import { z } from "zod";

/** Canonical tone-preset literals (043). */
export const STYLE_PRESETS = [
  "default",
  "professional",
  "friendly",
  "frank",
  "quirky",
  "concise",
  "cynical",
] as const;

/** Canonical style-trait literals (043). */
export const CHARACTERISTICS = [
  "warm",
  "enthusiastic",
  "headers_lists",
  "emoji",
] as const;

/** Canonical risk-appetite literals (043). */
export const RISK_APPETITES = ["conservative", "balanced", "aggressive"] as const;

export const DISPLAY_NAME_MAX_LENGTH = 40;
export const TIMEZONE_MAX_LENGTH = 64;

/** The inline copy the setup dialog and Settings show for a refused name. */
export const DISPLAY_NAME_RULE_MESSAGE = "One line, no links.";

/** Line breaks, controls, and invisible format characters except the zero-width joiner. */
const FORBIDDEN_NAME_CHARACTER = /[\p{Cc}\p{Zl}\p{Zp}]|(?!\u200D)\p{Cf}/u;
const URL_LIKE = /[a-z][a-z0-9+.-]*:\/\/|\b(?:javascript|data|mailto|file|vbscript):|\bwww\./i;
const MARKDOWN_LINK = /\]\s*[([]|<[^>]*:[^>]*>/;

/**
 * True when an already-trimmed display name is one plain line with no link.
 * Length is checked by the schema, not here.
 */
export function isPlainDisplayName(value: string): boolean {
  return !FORBIDDEN_NAME_CHARACTER.test(value) && !URL_LIKE.test(value) && !MARKDOWN_LINK.test(value);
}

/** True when `Intl.DateTimeFormat` knows the zone and names it (not a fixed offset). */
export function isKnownTimezone(value: string): boolean {
  try {
    const canonical = new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
    return /^[A-Za-z]/.test(canonical) && canonical.length <= TIMEZONE_MAX_LENGTH;
  } catch {
    return false;
  }
}

const personalizationFields = {
  /** "Instructions for Vex": free-form standing style/preference notes. */
  instructionsMd: z.string().trim().min(1).max(4000).nullable(),
  /** "What best describes your work?" */
  workDescription: z.string().trim().min(1).max(120).nullable(),
  /** Optional (see file header): omitted or `null` both mean "unset". */
  stylePreset: z.enum(STYLE_PRESETS).nullable().optional(),
  /** Optional (see file header): omitted or `[]` both mean "no traits set". */
  characteristics: z
    .array(z.enum(CHARACTERISTICS))
    .max(4)
    .refine((values) => new Set(values).size === values.length, {
      message: "Characteristics must be unique.",
    })
    .optional(),
  /** Optional (see file header): omitted or `null` both mean "unset". */
  riskAppetite: z.enum(RISK_APPETITES).nullable().optional(),
};

/** The read shape: length checks only, so an older stored value still reads. */
export const userProfileSchema = z
  .object({
    /** "What should Vex call you?" */
    displayName: z.string().trim().min(1).max(DISPLAY_NAME_MAX_LENGTH).nullable(),
    ...personalizationFields,
    /** The user's IANA time zone; `null` or omitted means follow this device. */
    timezone: z.string().trim().min(1).max(TIMEZONE_MAX_LENGTH).nullable().optional(),
  })
  .strict();

export type UserProfile = z.infer<typeof userProfileSchema>;

/** The write shape: the display name and time zone rules apply. */
export const userProfileWriteSchema = z
  .object({
    displayName: z
      .string()
      .trim()
      .min(1)
      .max(DISPLAY_NAME_MAX_LENGTH)
      .refine(isPlainDisplayName, { message: DISPLAY_NAME_RULE_MESSAGE })
      .nullable(),
    ...personalizationFields,
    /** `null` means follow this device's zone; omitted keeps the stored zone. */
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(TIMEZONE_MAX_LENGTH)
      .refine(isKnownTimezone, { message: "Unknown time zone." })
      .nullable()
      .optional(),
  })
  .strict();

/**
 * The `vex.settings.setUserProfile` input: any subset of the write fields,
 * with at least one present. A key that is absent (or `undefined`) keeps the
 * stored value, so a Settings row that edits one field never clears another;
 * `null` clears. Unknown keys are refused.
 */
export const userProfilePatchSchema = userProfileWriteSchema
  .partial()
  .strict()
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), {
    message: "Nothing to save.",
  });

export type UserProfilePatch = z.infer<typeof userProfilePatchSchema>;
