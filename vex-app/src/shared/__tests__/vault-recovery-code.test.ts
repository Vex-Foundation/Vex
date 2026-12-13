/**
 * The recovery code's shape: 130 random bits and a 20-bit checksum as
 * Crockford base32 after VEXR, read back whatever the case, dashes or
 * look-alike letters, and never mistaken for a wallet seed phrase.
 */

import { describe, expect, it } from "vitest";
import {
  CROCKFORD_ALPHABET,
  formatRecoveryCode,
  matchesRecoveryCodeLastGroup,
  parseRecoveryCode,
  RECOVERY_CODE_BODY_LENGTH,
  RECOVERY_CODE_ENTROPY_BITS,
  RECOVERY_CODE_PARSE_COPY,
  RECOVERY_CODE_PATTERN,
  recoveryCodeChecksum,
  recoveryCodeDataFromBytes,
  recoveryCodeFromData,
  recoveryCodeLastGroup,
} from "../vault-recovery-code.js";

const DATA = "0123456789ABCDEFGHJKMNPQRS";
const CODE = recoveryCodeFromData(DATA);
const BODY = CODE.replace(/^VEXR-/, "").replaceAll("-", "");

describe("the recovery code's format", () => {
  it("carries at least 128 random bits in Crockford base32, with a 4-symbol checksum, in groups after VEXR", () => {
    expect(RECOVERY_CODE_ENTROPY_BITS).toBeGreaterThanOrEqual(128);
    expect(CODE).toMatch(RECOVERY_CODE_PATTERN);
    expect(CODE.split("-")).toHaveLength(7);
    expect(BODY).toHaveLength(RECOVERY_CODE_BODY_LENGTH);
    expect(BODY.slice(0, 26)).toBe(DATA);
    expect(BODY.slice(26)).toBe(recoveryCodeChecksum(DATA));
    expect(CROCKFORD_ALPHABET).toHaveLength(32);
    for (const absent of ["I", "L", "O", "U"]) expect(CROCKFORD_ALPHABET).not.toContain(absent);
  });

  it("reads the first 130 bits of the random bytes, five bits a symbol", () => {
    expect(recoveryCodeDataFromBytes(new Uint8Array(17))).toBe("0".repeat(26));
    expect(recoveryCodeDataFromBytes(new Uint8Array(17).fill(0xff))).toBe("Z".repeat(26));
    // 0b00001 00010 ... : the first byte 0x08 is the symbols "1" then the top of the next.
    expect(recoveryCodeDataFromBytes(Uint8Array.from([0x08, ...new Array<number>(16).fill(0)])).slice(0, 2)).toBe("10");
    expect(() => recoveryCodeDataFromBytes(new Uint8Array(16))).toThrow(RangeError);
  });

  it("is nothing like a seed phrase: no words, only upper-case symbols and digits", () => {
    expect(CODE).not.toMatch(/[a-z]/);
    expect(CODE).not.toMatch(/\s/);
    expect(formatRecoveryCode(BODY)).toBe(CODE);
  });
});

describe("reading a code back", () => {
  it("takes it with or without the prefix, in any case, with spaces or dashes anywhere", () => {
    for (const typed of [
      CODE,
      CODE.toLowerCase(),
      BODY,
      BODY.toLowerCase(),
      CODE.replaceAll("-", " "),
      ` ${CODE.replaceAll("-", "  ")} `,
      BODY.match(/.{1,3}/g)?.join("-") ?? "",
    ]) {
      expect(parseRecoveryCode(typed)).toEqual({ ok: true, body: BODY });
    }
  });

  it("reads I and L as 1 and O as 0, as Crockford defined them", () => {
    const withOnes = recoveryCodeFromData("1111100000ABCDEFGHJKMNPQRS");
    const body = withOnes.replace(/^VEXR-/, "").replaceAll("-", "");
    const lookAlikes = withOnes.replace("11111", "IlLi1").replace("00000", "OoO0o");
    expect(parseRecoveryCode(lookAlikes)).toEqual({ ok: true, body });
  });

  it("catches a typo with the checksum, before any key is derived", () => {
    const typo = `${BODY.slice(0, 5)}${BODY[5] === "A" ? "B" : "A"}${BODY.slice(6)}`;
    expect(parseRecoveryCode(typo)).toEqual({ ok: false, reason: "checksum" });
    const swapped = `${BODY[1] ?? ""}${BODY[0] ?? ""}${BODY.slice(2)}`;
    expect(parseRecoveryCode(swapped)).toEqual({ ok: false, reason: "checksum" });
  });

  it("names a short, long, empty or strange code", () => {
    expect(parseRecoveryCode("   ")).toEqual({ ok: false, reason: "empty" });
    expect(parseRecoveryCode(BODY.slice(0, 29))).toEqual({ ok: false, reason: "length" });
    expect(parseRecoveryCode(`${BODY}0`)).toEqual({ ok: false, reason: "length" });
    expect(parseRecoveryCode(`${BODY.slice(0, 29)}U`)).toEqual({ ok: false, reason: "characters" });
    expect(parseRecoveryCode(`${BODY.slice(0, 29)}!`)).toEqual({ ok: false, reason: "characters" });
  });

  it("refuses a pasted wallet seed phrase by name", () => {
    const phrase = "abandon ability able about above absent absorb abstract absurd abuse access accident";
    expect(parseRecoveryCode(phrase)).toEqual({ ok: false, reason: "seed_phrase" });
    expect(parseRecoveryCode(`${phrase} account accuse achieve acid acoustic acquire across act action actor actress actual`)).toEqual({
      ok: false,
      reason: "seed_phrase",
    });
    expect(RECOVERY_CODE_PARSE_COPY.seed_phrase).toContain("seed phrase");
  });
});

describe("confirming the last group", () => {
  it("is the code's last group, read as a code is read", () => {
    const last = recoveryCodeLastGroup(CODE);
    expect(last).toHaveLength(5);
    expect(CODE.endsWith(`-${last}`)).toBe(true);
    expect(matchesRecoveryCodeLastGroup(CODE, last.toLowerCase())).toBe(true);
    expect(matchesRecoveryCodeLastGroup(CODE, ` ${last} `)).toBe(true);
    expect(matchesRecoveryCodeLastGroup(CODE, last.slice(0, 4))).toBe(false);
    expect(matchesRecoveryCodeLastGroup("", "")).toBe(false);
  });
});
