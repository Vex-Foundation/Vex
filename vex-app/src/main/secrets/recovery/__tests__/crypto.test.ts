/**
 * The recovery code's sealing, on the real Node crypto and the real scrypt:
 * a code makes a keypair, a password sealed to its public key opens with the
 * code and nothing else, and a changed byte anywhere fails.
 */

import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { parseRecoveryCode, RECOVERY_CODE_PATTERN } from "@shared/vault-recovery-code.js";
import {
  deriveRecoveryKeyPair,
  generateRecoveryCode,
  newRecoveryKdf,
  openRecoveryPassword,
  RECOVERY_KDF_PARAMS,
  RecoveryUnsealError,
  samePublicKey,
  sealRecoveryPassword,
  type SealedRecoveryPassword,
} from "../crypto.js";

const FAST = { N: 16_384, r: 8, p: 1 } as const;
const PASSWORD = "a-test-master-password-7x";

function bodyOf(code: string): string {
  const parsed = parseRecoveryCode(code);
  if (!parsed.ok) throw new Error(`not a code: ${parsed.reason}`);
  return parsed.body;
}

function flip(buffer: Buffer, index = 0): Buffer {
  const copy = Buffer.from(buffer);
  copy[index] = (copy[index] ?? 0) ^ 0x01;
  return copy;
}

describe("making a code", () => {
  it("draws 17 bytes from the random source and formats them with a checksum", () => {
    const sizes: number[] = [];
    const code = generateRecoveryCode((size) => {
      sizes.push(size);
      return randomBytes(size);
    });
    expect(sizes).toEqual([17]);
    expect(code).toMatch(RECOVERY_CODE_PATTERN);
    expect(parseRecoveryCode(code).ok).toBe(true);
  });

  it("never repeats across many draws from crypto.randomBytes", () => {
    const codes = new Set(Array.from({ length: 200 }, () => generateRecoveryCode()));
    expect(codes.size).toBe(200);
  });

  it("uses the vault's own scrypt standard with a fresh 16-byte salt", () => {
    expect(RECOVERY_KDF_PARAMS).toEqual({ N: 131_072, r: 8, p: 1 });
    const one = newRecoveryKdf();
    const two = newRecoveryKdf();
    expect(one.salt).toHaveLength(16);
    expect(one.salt.equals(two.salt)).toBe(false);
    expect({ N: one.N, r: one.r, p: one.p }).toEqual(RECOVERY_KDF_PARAMS);
  });
});

describe("sealing and opening", () => {
  it("round-trips the password through the code's public key, with the default scrypt cost", async () => {
    const code = generateRecoveryCode();
    const kdf = newRecoveryKdf();
    const pair = await deriveRecoveryKeyPair(bodyOf(code), kdf);
    expect(pair.publicKey).toHaveLength(32);
    const sealed = sealRecoveryPassword(PASSWORD, pair.publicKey);
    // Sealing needs only the public key; a fresh derive from the code opens it.
    const again = await deriveRecoveryKeyPair(bodyOf(code.toLowerCase()), kdf);
    expect(samePublicKey(again.publicKey, pair.publicKey)).toBe(true);
    expect(openRecoveryPassword(sealed, again)).toBe(PASSWORD);
  });

  it("hides the password's length in 128-byte blocks and uses a fresh ephemeral key and nonce each time", async () => {
    const pair = await deriveRecoveryKeyPair(bodyOf(generateRecoveryCode()), newRecoveryKdf(FAST));
    const short = sealRecoveryPassword("ten-chars!", pair.publicKey);
    const longer = sealRecoveryPassword("a-rather-longer-password-of-forty-chars", pair.publicKey);
    expect(short.ciphertext).toHaveLength(128);
    expect(longer.ciphertext).toHaveLength(128);
    expect(short.ephemeralPublicKey.equals(longer.ephemeralPublicKey)).toBe(false);
    expect(short.nonce.equals(longer.nonce)).toBe(false);
    const unicode = "pässwörd-ünïcode-密码-1";
    expect(openRecoveryPassword(sealRecoveryPassword(unicode, pair.publicKey), pair)).toBe(unicode);
  });

  it("a wrong code derives another public key and cannot open the seal", async () => {
    const kdf = newRecoveryKdf(FAST);
    const right = await deriveRecoveryKeyPair(bodyOf(generateRecoveryCode()), kdf);
    const wrong = await deriveRecoveryKeyPair(bodyOf(generateRecoveryCode()), kdf);
    expect(samePublicKey(wrong.publicKey, right.publicKey)).toBe(false);
    const sealed = sealRecoveryPassword(PASSWORD, right.publicKey);
    expect(() => openRecoveryPassword(sealed, wrong)).toThrow(RecoveryUnsealError);
    // The right code under another salt is another key too.
    const otherSalt = await deriveRecoveryKeyPair(bodyOf(generateRecoveryCode()), newRecoveryKdf(FAST));
    expect(samePublicKey(otherSalt.publicKey, right.publicKey)).toBe(false);
  });

  it("a changed byte in any part of the seal fails, and the error carries no secret", async () => {
    const pair = await deriveRecoveryKeyPair(bodyOf(generateRecoveryCode()), newRecoveryKdf(FAST));
    const sealed = sealRecoveryPassword(PASSWORD, pair.publicKey);
    const tampered: SealedRecoveryPassword[] = [
      { ...sealed, ciphertext: flip(sealed.ciphertext, 5) },
      { ...sealed, tag: flip(sealed.tag) },
      { ...sealed, nonce: flip(sealed.nonce) },
      { ...sealed, ephemeralPublicKey: flip(sealed.ephemeralPublicKey, 3) },
      { ...sealed, nonce: sealed.nonce.subarray(0, 8) },
    ];
    for (const seal of tampered) {
      let caught: unknown = null;
      try {
        openRecoveryPassword(seal, pair);
      } catch (cause) {
        caught = cause;
      }
      expect(caught).toBeInstanceOf(RecoveryUnsealError);
      expect(String(caught)).not.toContain(PASSWORD);
    }
    // The AAD binds the public key: the right private key with a different
    // stated public key does not open it.
    expect(() => openRecoveryPassword(sealed, { privateKey: pair.privateKey, publicKey: flip(pair.publicKey, 7) })).toThrow(
      RecoveryUnsealError,
    );
  });
});
