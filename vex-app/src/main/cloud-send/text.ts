/**
 * Text on its way out of this computer: made plain, and searched for secrets.
 *
 * The search refuses rather than guesses. A 64-digit hex number is a
 * transaction id or a private key and nothing can tell which, so it counts as
 * a key. Public addresses are left alone.
 */

import {
  API_KEY_PREFIX_RE,
  findBip39MnemonicRun,
  JWT_RE,
  PRIVATE_KEY_LABELLED_RE,
  RAW_HEX_KEY_RE,
} from "@vex-lib/diagnostics/secret-detectors.js";

/**
 * Controls, lone surrogates and characters nobody can see, the ones that turn
 * the writing direction included. The two joiners stay: emoji and several
 * scripts need them.
 */
const UNSEEN = /(?![\u200C\u200D])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu;

/** One plain line. */
export function cleanLine(value: string): string {
  return value.replace(/\s/g, " ").replace(UNSEEN, "").replace(/ {2,}/g, " ").trim();
}

/** Plain text that keeps its line breaks. */
export function cleanText(value: string): string {
  return value
    .replace(/\r\n?|[\p{Zl}\p{Zp}]/gu, "\n")
    .replace(/\t/g, " ")
    .split("\n")
    .map((part) => part.replace(UNSEEN, ""))
    .join("\n")
    .trim();
}

/** At most `max` characters, never half of one. */
export function clip(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
}

const HEX_KEY = /(?<![0-9a-z])(?:0x)?[0-9a-f]{64}(?![0-9a-z])/gi;
const SERVICE_TOKEN = /\b(?:gh[opsru]_|github_pat_|xox[abeprs]-|AKIA|vxd_)[A-Za-z0-9_-]{12,}/g;
const LABELLED =
  /\b(?:password|passphrase|passwd|pwd|api[ _-]?key|secret|client[ _-]?secret|(?:access|auth|bearer)[ _-]?token|(?:seed|recovery)[ _-]?phrase|private[ _-]?key)["'`]?\s*(?:[:=]\s*["'`]?\S{4,}|is\s+(?=\S*\d)\S{6,})/gi;
/** An unbroken run long enough to be a key, once addresses are set aside. */
const LONG_RUN = /(?<![A-Za-z0-9+=_-])[A-Za-z0-9+_-]{32,}={0,2}/g;
const PUBLIC_ADDRESS = /^(?:0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/;

const looksRandom = (run: string): boolean => /\d/.test(run) && /[a-z]/.test(run) && /[A-Z]/.test(run);

const REMOVED = "[removed]";

/** The same text with everything that looks like a secret taken out. */
export function hideSecrets(value: string): string {
  // Joiners could split a key in two.
  let out = value.replace(/[\u200C\u200D](?=[\x21-\x7e])/g, "");
  for (const shape of [PRIVATE_KEY_LABELLED_RE, RAW_HEX_KEY_RE, API_KEY_PREFIX_RE, JWT_RE, SERVICE_TOKEN, LABELLED, HEX_KEY])
    out = out.replace(shape, REMOVED);
  out = out.replace(LONG_RUN, (run) => (!PUBLIC_ADDRESS.test(run) && looksRandom(run) ? REMOVED : run));
  // Letters only, whatever the case and whatever numbers or commas stand between the words.
  for (;;) {
    const run = findBip39MnemonicRun(out.replace(/[A-Z]/g, (letter) => letter.toLowerCase()));
    if (run === null) return out;
    out = `${out.slice(0, run.start)}${REMOVED}${out.slice(run.end)}`;
  }
}

export function holdsSecret(value: string): boolean {
  return hideSecrets(value) !== value.replace(/[\u200C\u200D](?=[\x21-\x7e])/g, "");
}

/** A part of a web address long and mixed enough to be a sign-in in disguise. */
export function addressHoldsSecret(address: string): boolean {
  if (holdsSecret(address)) return true;
  const url = new URL(address);
  return [...url.hostname.split("."), ...url.pathname.split("/")].some(
    (part) => part.length >= 20 && /\d/.test(part) && /[a-z]/i.test(part),
  );
}
