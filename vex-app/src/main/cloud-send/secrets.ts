/**
 * The search for keys and passwords in text on its way out.
 *
 * It refuses rather than guesses: a long hex number is a hash or a key and
 * nothing can tell which, so it counts as a key. Public addresses are left
 * alone. It finds shapes, not meaning, so it is a help and never a promise:
 * the user is told to read the text too.
 */

import { API_KEY_PREFIX_RE, JWT_RE, PRIVATE_KEY_LABELLED_RE, RAW_HEX_KEY_RE } from "@vex-lib/diagnostics/secret-detectors.js";
import { searchable } from "@shared/plain-text.js";
import { findNamed } from "./passwords.js";
import { findPhrases, type Found } from "./phrases.js";

const SERVICE_TOKENS = [
  // GitHub, GitLab, Slack, AWS key ids and Vex's own.
  /(?<![A-Za-z0-9])(?:gh[opsru]_|github_pat_|glpat-|xox[a-z]-|xoxe\.xox[a-z]-|xapp-|AKIA|ASIA|vxd_)[A-Za-z0-9_-]{12,}/g,
  /(?<![A-Za-z0-9])(?:hf_|npm_|gsk_|xai-|whsec_|rk_live_)[A-Za-z0-9]{20,}/g,
  /hooks\.slack\.com\/(?:services|workflows|triggers)\/\S+/gi,
  // A Telegram bot.
  /(?<!\d)\d{6,12}:[A-Za-z0-9_-]{30,}/g,
  // A sign-in inside a web address.
  /:\/\/[^\s/:@]{1,200}:[^\s/@]{1,200}@/g,
  /-----BEGIN [A-Z ]{1,40}-----[\s\S]*?(?:-----END [A-Z ]{1,40}-----|$)/g,
];

/** A key as a list of bytes: 32 or more small numbers in a row. */
const BYTES = /(?<![0-9a-z])(?:(?:0x)?[0-9a-f]{1,3}[\s,;:-]{1,4}){31,}(?:0x)?[0-9a-f]{1,3}(?![0-9a-z])/gi;
const HEX = /(?<![0-9a-z])(?:0x)?[0-9a-f]{32,}(?![0-9a-z])/gi;
/** Letters and digits without a break, long enough to be a key. */
const RUN = /(?<![A-Za-z0-9])[A-Za-z0-9]{24,}(?![A-Za-z0-9])/g;
const DASHED_RUN = /(?<![A-Za-z0-9+_-])[A-Za-z0-9+_-]{32,}={0,2}/g;
const SLASHED_RUN = /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{40,}={0,2}(?![A-Za-z0-9+/])/g;

/** An EVM, Solana or Bitcoin address, which is not a secret. */
const isAddress = (run: string): boolean =>
  /^(?:0x[0-9a-f]{40}|bc1[02-9ac-hj-np-z]{11,71})$/i.test(run) ||
  /^[1-9A-HJ-NP-Za-km-z]{42,44}$/.test(run) ||
  /^(?=.*1{8})[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(run);
const hasBoth = (run: string): boolean => /\d/.test(run) && /[a-z]/i.test(run);
const hasAll = (run: string): boolean => /\d/.test(run) && /[a-z]/.test(run) && /[A-Z]/.test(run);

const REMOVED = "[removed]";

function cut(text: string, found: readonly Found[]): string {
  let out = "";
  let at = 0;
  for (const { start, end } of found) {
    if (end <= at) continue;
    out += start < at ? "" : `${text.slice(at, start)}${REMOVED}`;
    at = end;
  }
  return out + text.slice(at);
}

function redact(text: string): string {
  let out = text;
  for (const shape of [PRIVATE_KEY_LABELLED_RE, RAW_HEX_KEY_RE]) out = out.replace(shape, REMOVED);
  out = cut(out, findPhrases(out));
  out = cut(out, findNamed(out));
  for (const shape of [API_KEY_PREFIX_RE, JWT_RE, ...SERVICE_TOKENS, BYTES]) out = out.replace(shape, REMOVED);
  for (const [shape, isKey] of [
    [HEX, () => true],
    [SLASHED_RUN, hasAll],
    [DASHED_RUN, hasAll],
    [RUN, hasBoth],
  ] as const)
    out = out.replace(shape, (run) => (!isAddress(run) && isKey(run) ? REMOVED : run));
  return out;
}

/** The same text with everything that looks like a secret taken out. */
export function hideSecrets(value: string): string {
  const text = searchable(value);
  const out = redact(text);
  return out === text ? value : out;
}

export function holdsSecret(value: string): boolean {
  const text = searchable(value);
  return redact(text) !== text;
}
