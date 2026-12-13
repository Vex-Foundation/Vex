/**
 * `vault-recovery.json`, beside Touch ID's settings file in the config
 * folder: the code's public key, its scrypt salt and parameters, and the
 * master password sealed to that public key. Base64 throughout.
 *
 * NEVER the code, never the password, never the private key.
 *
 * Written atomically (a private temp file renamed over the record) with mode
 * 0600. A password change that cannot seal the new password replaces the
 * record with a LAPSED marker (`{ version, lapsed: true }`, no key material),
 * so Settings can say the code needs making again; a vault reset deletes the
 * file.
 */

import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  RECOVERY_KDF_MAX_N,
  RECOVERY_KDF_MIN_N,
  RECOVERY_RECORD_VERSION,
  RECOVERY_SALT_BYTES,
  type RecoveryKdf,
  type SealedRecoveryPassword,
} from "./crypto.js";

/** Base64 that decodes to exactly `bytes` bytes (or, with `max`, 1..max). */
function base64Bytes(bytes: number, max?: number) {
  return z
    .string()
    .regex(/^[A-Za-z0-9+/]+={0,2}$/)
    .refine((value) => {
      const length = Buffer.from(value, "base64").length;
      return max === undefined ? length === bytes : length >= bytes && length <= max;
    });
}

const isPowerOfTwo = (n: number): boolean => Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;

export const vaultRecoveryRecordSchema = z
  .object({
    version: z.literal(RECOVERY_RECORD_VERSION),
    kdf: z
      .object({
        salt: base64Bytes(RECOVERY_SALT_BYTES),
        // Bounded so a planted record cannot ask the unlock for a giant derive.
        N: z.number().int().min(RECOVERY_KDF_MIN_N).max(RECOVERY_KDF_MAX_N).refine(isPowerOfTwo),
        r: z.literal(8),
        p: z.literal(1),
      })
      .strict(),
    publicKey: base64Bytes(32),
    sealed: z
      .object({
        ephemeralPublicKey: base64Bytes(32),
        nonce: base64Bytes(12),
        // A password of up to 1024 characters, padded to 128-byte blocks.
        ciphertext: base64Bytes(128, 8192),
        tag: base64Bytes(16),
      })
      .strict(),
  })
  .strict();
export type VaultRecoveryRecordFile = z.infer<typeof vaultRecoveryRecordSchema>;

const lapsedSchema = z.object({ version: z.literal(RECOVERY_RECORD_VERSION), lapsed: z.literal(true) }).strict();

export interface VaultRecoveryRecord {
  readonly kdf: RecoveryKdf;
  readonly publicKey: Buffer;
  readonly sealed: SealedRecoveryPassword;
}

export type VaultRecoveryRecordRead =
  | { readonly kind: "none" }
  | { readonly kind: "lapsed" }
  | { readonly kind: "unreadable" }
  | { readonly kind: "record"; readonly record: VaultRecoveryRecord };

const b64 = (value: string): Buffer => Buffer.from(value, "base64");

export async function readVaultRecoveryRecord(filePath: string): Promise<VaultRecoveryRecordRead> {
  let text: string;
  try {
    text = await fs.readFile(filePath, "utf8");
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return { kind: "none" };
    return { kind: "unreadable" };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { kind: "unreadable" };
  }
  if (lapsedSchema.safeParse(json).success) return { kind: "lapsed" };
  const parsed = vaultRecoveryRecordSchema.safeParse(json);
  if (!parsed.success) return { kind: "unreadable" };
  const { kdf, publicKey, sealed } = parsed.data;
  return {
    kind: "record",
    record: {
      kdf: { salt: b64(kdf.salt), N: kdf.N, r: kdf.r, p: kdf.p },
      publicKey: b64(publicKey),
      sealed: {
        ephemeralPublicKey: b64(sealed.ephemeralPublicKey),
        nonce: b64(sealed.nonce),
        ciphertext: b64(sealed.ciphertext),
        tag: b64(sealed.tag),
      },
    },
  };
}

async function writeAtomically(filePath: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, filePath);
  } catch (cause) {
    await fs.unlink(tmp).catch(() => undefined);
    throw cause;
  }
}

export async function writeVaultRecoveryRecord(filePath: string, record: VaultRecoveryRecord): Promise<void> {
  const file: VaultRecoveryRecordFile = vaultRecoveryRecordSchema.parse({
    version: RECOVERY_RECORD_VERSION,
    kdf: { salt: record.kdf.salt.toString("base64"), N: record.kdf.N, r: record.kdf.r, p: record.kdf.p },
    publicKey: record.publicKey.toString("base64"),
    sealed: {
      ephemeralPublicKey: record.sealed.ephemeralPublicKey.toString("base64"),
      nonce: record.sealed.nonce.toString("base64"),
      ciphertext: record.sealed.ciphertext.toString("base64"),
      tag: record.sealed.tag.toString("base64"),
    },
  });
  await writeAtomically(filePath, file);
}

/** Replace the record with the lapsed marker; delete it if even that cannot be written. */
export async function markVaultRecoveryLapsed(filePath: string): Promise<void> {
  try {
    await writeAtomically(filePath, { version: RECOVERY_RECORD_VERSION, lapsed: true });
  } catch {
    await removeVaultRecoveryRecord(filePath);
  }
}

export async function removeVaultRecoveryRecord(filePath: string): Promise<void> {
  try {
    await fs.unlink(filePath);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
  }
}
