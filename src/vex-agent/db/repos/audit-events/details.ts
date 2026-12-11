/**
 * What an audit row may keep (migration 191): only the closed list of detail
 * keys (`AUDIT_DETAIL_KEYS`), only short strings, and never a value that looks
 * like a secret. A value that fails is dropped, not stored and not logged.
 *
 * The secret check is a second line. The first is that no caller passes a
 * secret: every call site builds its details from public fields (a network, a
 * venue, a public address, a label). The check catches the mistake where a
 * key or a private key ends up in one of those fields anyway.
 */

import { AUDIT_DETAIL_KEYS, type AuditDetailKey, type AuditDetails } from "./catalogue.js";

/** The longest value a row keeps; longer is dropped (Cloud's limit too). */
export const MAX_DETAIL_LENGTH = 120;

const DETAIL_KEYS: ReadonlySet<string> = new Set(AUDIT_DETAIL_KEYS);

/**
 * Shapes a secret takes, tested against the whole value:
 * - 64 or more hex digits (an EVM private key, a 32-byte seed, an API secret);
 * - one unbroken token of 45 or more key characters, with letters and digits
 *   in it: longer than any public address (an EVM address is 42, a Solana one
 *   at most 44), as long as most API keys, Solana secret keys (87 or 88
 *   base58) and JWTs, where a long tool name of words has no digit;
 * - a known key prefix (`sk-`, `sk_live_`, `xprv`, `Bearer `), a JWT or a PEM
 *   block;
 * - twelve or more short lowercase words in a row, the shape of a seed phrase.
 */
const SECRET_SHAPES: ReadonlyArray<RegExp> = [
  /(?:0x)?[0-9a-fA-F]{64,}/,
  /(?=[A-Za-z0-9_\-+/=]*[0-9])(?=[A-Za-z0-9_\-+/=]*[A-Za-z])[A-Za-z0-9_\-+/=]{45,}/,
  /\b(?:sk|rk|pk)[-_](?:live|test|proj|ant)?[-_]?[A-Za-z0-9]{8,}/,
  /\b[xyz]prv[1-9A-HJ-NP-Za-km-z]{20,}/,
  /\bBearer\s+\S+/i,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./,
  /-----BEGIN [A-Z ]*-----/,
  /^(?:\s*[a-z]{3,8}\b){12,}\s*$/,
];

/** True when `value` looks like a key, a private key, a token or a seed phrase. */
export function looksLikeSecret(value: string): boolean {
  return SECRET_SHAPES.some((shape) => shape.test(value));
}

function isDetailKey(key: string): key is AuditDetailKey {
  return DETAIL_KEYS.has(key);
}

/**
 * The details a row keeps: known keys only, non-empty strings of at most
 * {@link MAX_DETAIL_LENGTH}, none that looks like a secret. Returns the kept
 * object and the keys it dropped (names only, for the log).
 */
export function keptDetails(details: AuditDetails | undefined): {
  readonly kept: AuditDetails;
  readonly dropped: ReadonlyArray<string>;
} {
  const kept: Partial<Record<AuditDetailKey, string>> = {};
  const dropped: string[] = [];
  if (details === undefined) return { kept, dropped };
  for (const [key, value] of Object.entries(details)) {
    if (value === undefined) continue;
    if (
      !isDetailKey(key) ||
      typeof value !== "string" ||
      value.trim() === "" ||
      value.length > MAX_DETAIL_LENGTH ||
      looksLikeSecret(value)
    ) {
      dropped.push(key);
      continue;
    }
    kept[key] = value.trim();
  }
  return { kept, dropped };
}
