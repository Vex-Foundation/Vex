/**
 * The one rule for the user's display name and time zone.
 *
 * The display name is user- or model-written text that lands in the static
 * identity layer of the system prompt ("Address the user as ..."), so it is
 * held to a shape that cannot carry a second instruction: one trimmed line of
 * 1 to 40 characters, no control or invisible formatting characters, and no
 * link of any kind. The time zone must be a zone `Intl.DateTimeFormat`
 * accepts, and is returned under its canonical name.
 *
 * Pure functions, no I/O. The Settings IPC schema
 * (`vex-app/src/shared/schemas/user-profile.ts`) mirrors these rules, and a
 * parity test keeps the two in step.
 */

export const DISPLAY_NAME_MAX_LENGTH = 40;
export const TIMEZONE_MAX_LENGTH = 64;

export type ProfileRuleResult =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false };

const REFUSED: ProfileRuleResult = { ok: false };

/**
 * Line breaks, C0/C1 controls, and invisible format characters (bidi
 * overrides, zero-width spaces). The zero-width joiner (U+200D) is the one
 * format character kept, because emoji sequences need it.
 */
const FORBIDDEN_CHARACTER = /[\p{Cc}\p{Zl}\p{Zp}]|(?!‍)\p{Cf}/u;

/** A URL scheme (`https://`, `ftp://`), a bare script or data scheme, or `www.`. */
const URL_LIKE = /[a-z][a-z0-9+.-]*:\/\/|\b(?:javascript|data|mailto|file|vbscript):|\bwww\./i;

/** A markdown link or image: `[text](target)`, `[text][ref]`, or `<https://...>`-style autolink. */
const MARKDOWN_LINK = /\]\s*[([]|<[^>]*:[^>]*>/;

/** A display name the prompt can carry as one plain line, or a refusal. */
export function parseDisplayName(raw: unknown): ProfileRuleResult {
  if (typeof raw !== "string") return REFUSED;
  const value = raw.trim();
  if (FORBIDDEN_CHARACTER.test(value)) return REFUSED;
  if (value.length < 1 || value.length > DISPLAY_NAME_MAX_LENGTH) return REFUSED;
  if (URL_LIKE.test(value) || MARKDOWN_LINK.test(value)) return REFUSED;
  return { ok: true, value };
}

/**
 * A time zone `Intl.DateTimeFormat` accepts, as its canonical name, or a
 * refusal. Fixed UTC offsets ("+01:00") are refused: the stored value is an
 * IANA zone name, so daylight saving follows the place, not a frozen offset.
 */
export function parseTimezone(raw: unknown): ProfileRuleResult {
  if (typeof raw !== "string") return REFUSED;
  const candidate = raw.trim();
  if (candidate.length < 1 || candidate.length > TIMEZONE_MAX_LENGTH) return REFUSED;
  let canonical: string;
  try {
    canonical = new Intl.DateTimeFormat("en-US", { timeZone: candidate }).resolvedOptions().timeZone;
  } catch {
    return REFUSED;
  }
  if (!/^[A-Za-z]/.test(canonical) || canonical.length > TIMEZONE_MAX_LENGTH) return REFUSED;
  return { ok: true, value: canonical };
}
