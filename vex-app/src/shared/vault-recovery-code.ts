/**
 * The vault recovery code's shape: how it is written, read back and checked
 * for typos. Pure, so main and the renderer read a code the same way; the
 * code itself is made only in main (`main/secrets/recovery/crypto.ts`), from
 * `crypto.randomBytes`.
 *
 * THE FORMAT. `VEXR-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX`: the prefix, then 30
 * Crockford base32 symbols in six groups of five. The first 26 symbols carry
 * 130 random bits; the last 4 are a 20-bit checksum (the top 20 bits of a
 * CRC-32 over the prefix and the 26), so a typo is caught before the slow KDF
 * runs and before the unlock throttle hears about it. One code in a million
 * with a typo passes the checksum; the KDF then refuses it as a wrong code.
 *
 * It must never look like a wallet seed phrase: no words, upper case, a
 * fixed prefix, digits among the letters. A pasted seed phrase is named as
 * one and refused before anything else (`seed_phrase`).
 *
 * READING IT BACK. Case does not matter, dashes and spaces are ignored, and
 * Crockford's look-alikes are read as he defined them: I and L as 1, O as 0.
 * The prefix may be typed or left out.
 */

export const RECOVERY_CODE_PREFIX = "VEXR";
/** Symbols of randomness: 26 x 5 = 130 bits. */
export const RECOVERY_CODE_DATA_LENGTH = 26;
/** Symbols of checksum: 4 x 5 = 20 bits. */
export const RECOVERY_CODE_CHECK_LENGTH = 4;
export const RECOVERY_CODE_BODY_LENGTH = RECOVERY_CODE_DATA_LENGTH + RECOVERY_CODE_CHECK_LENGTH;
export const RECOVERY_CODE_GROUP_SIZE = 5;
/** Random bits a code carries. */
export const RECOVERY_CODE_ENTROPY_BITS = RECOVERY_CODE_DATA_LENGTH * 5;

/** Crockford's base32 alphabet: no I, L, O or U. */
export const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A formatted code, as Vex shows it. */
export const RECOVERY_CODE_PATTERN = /^VEXR(?:-[0-9A-HJKMNP-TV-Z]{5}){6}$/;

const CRC_TABLE: readonly number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table.push(c >>> 0);
  }
  return table;
})();

function crc32(text: string): number {
  let crc = 0xffffffff;
  for (let i = 0; i < text.length; i += 1) {
    crc = (CRC_TABLE[(crc ^ text.charCodeAt(i)) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** The 4 checksum symbols for 26 data symbols. */
export function recoveryCodeChecksum(data: string): string {
  const bits = crc32(`${RECOVERY_CODE_PREFIX}${data}`) >>> 12;
  let out = "";
  for (let i = RECOVERY_CODE_CHECK_LENGTH - 1; i >= 0; i -= 1) {
    out += CROCKFORD_ALPHABET[(bits >>> (i * 5)) & 31] ?? "0";
  }
  return out;
}

/**
 * The 26 data symbols from random bytes: the first 130 bits of at least 17
 * bytes, five bits a symbol, most significant first.
 */
export function recoveryCodeDataFromBytes(bytes: Uint8Array): string {
  if (bytes.length * 8 < RECOVERY_CODE_ENTROPY_BITS) {
    throw new RangeError("A recovery code needs at least 17 random bytes.");
  }
  let out = "";
  for (let symbol = 0; symbol < RECOVERY_CODE_DATA_LENGTH; symbol += 1) {
    let value = 0;
    for (let bit = 0; bit < 5; bit += 1) {
      const index = symbol * 5 + bit;
      const byte = bytes[index >> 3] ?? 0;
      value = (value << 1) | ((byte >> (7 - (index & 7))) & 1);
    }
    out += CROCKFORD_ALPHABET[value] ?? "0";
  }
  return out;
}

/** The 30-symbol body (data then checksum) as Vex shows it: `VEXR-XXXXX-...`. */
export function formatRecoveryCode(body: string): string {
  const groups: string[] = [];
  for (let i = 0; i < body.length; i += RECOVERY_CODE_GROUP_SIZE) {
    groups.push(body.slice(i, i + RECOVERY_CODE_GROUP_SIZE));
  }
  return [RECOVERY_CODE_PREFIX, ...groups].join("-");
}

/** A full code from 26 data symbols. */
export function recoveryCodeFromData(data: string): string {
  return formatRecoveryCode(`${data}${recoveryCodeChecksum(data)}`);
}

export type RecoveryCodeParseFailure = "empty" | "seed_phrase" | "characters" | "length" | "checksum";

export type RecoveryCodeParse =
  | { readonly ok: true; readonly body: string }
  | { readonly ok: false; readonly reason: RecoveryCodeParseFailure };

/** 12 or more plain words, as a wallet seed phrase is written. */
function looksLikeSeedPhrase(input: string): boolean {
  const words = input.trim().split(/\s+/);
  return words.length >= 12 && words.every((word) => /^[a-z]{3,8}$/i.test(word));
}

/** Upper case, no dashes or spaces, I and L as 1, O as 0. */
export function normalizeRecoveryCodeInput(input: string): string {
  return input
    .toUpperCase()
    .replace(/[\s-]+/g, "")
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0");
}

/**
 * Read a typed or pasted code. `body` is the canonical 30 symbols (no prefix,
 * no dashes), which is what the KDF is fed with the prefix in front of it.
 */
export function parseRecoveryCode(input: string): RecoveryCodeParse {
  if (input.trim().length === 0) return { ok: false, reason: "empty" };
  if (looksLikeSeedPhrase(input)) return { ok: false, reason: "seed_phrase" };
  let symbols = normalizeRecoveryCodeInput(input);
  if (symbols.length === RECOVERY_CODE_PREFIX.length + RECOVERY_CODE_BODY_LENGTH && symbols.startsWith(RECOVERY_CODE_PREFIX)) {
    symbols = symbols.slice(RECOVERY_CODE_PREFIX.length);
  }
  for (const symbol of symbols) {
    if (!CROCKFORD_ALPHABET.includes(symbol)) return { ok: false, reason: "characters" };
  }
  if (symbols.length !== RECOVERY_CODE_BODY_LENGTH) return { ok: false, reason: "length" };
  const data = symbols.slice(0, RECOVERY_CODE_DATA_LENGTH);
  const check = symbols.slice(RECOVERY_CODE_DATA_LENGTH);
  if (recoveryCodeChecksum(data) !== check) return { ok: false, reason: "checksum" };
  return { ok: true, body: symbols };
}

/** The words for a code that cannot be read, shown by main and the renderer alike. */
export const RECOVERY_CODE_PARSE_COPY: Readonly<Record<RecoveryCodeParseFailure, string>> = {
  empty: "Enter your recovery code.",
  seed_phrase:
    "That looks like a wallet seed phrase. Never type a seed phrase here. This field takes your Vex recovery code, which starts with VEXR.",
  characters: "A recovery code has only letters and numbers after VEXR. Check what you typed.",
  length: "That is not a whole recovery code. It has six groups of five after VEXR.",
  checksum: "This code has a typo. Check each group against the code you wrote down.",
};

/** The last group of a formatted code, which setup asks the person to type back. */
export function recoveryCodeLastGroup(code: string): string {
  const groups = code.split("-");
  return groups[groups.length - 1] ?? "";
}

/** Does what was typed match the last group, read as a code is read? */
export function matchesRecoveryCodeLastGroup(code: string, typed: string): boolean {
  const expected = recoveryCodeLastGroup(code);
  return expected.length > 0 && normalizeRecoveryCodeInput(typed) === expected;
}
