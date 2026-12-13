/**
 * The vault recovery code's cryptography, on Node's built-in crypto only.
 *
 * WHY A KEYPAIR. A password change must seal the NEW master password for the
 * code without knowing the code. So the code is never stored: it derives an
 * X25519 private key, and only the public key is kept. Anything can then be
 * sealed TO the code (the public key), and only the code opens it.
 *
 *   code ── scrypt(salt, N=2^17, r=8, p=1) ──> 32 bytes = X25519 private key
 *                                                  └─> public key (stored)
 *
 *   seal(password, publicKey):
 *     1. a fresh ephemeral X25519 keypair;
 *     2. ECDH(ephemeral private, public key) = shared secret;
 *     3. HKDF-SHA256(shared, salt = ephemeral public || public key,
 *        info = "vex-vault-recovery-v1") = a 32-byte AES key;
 *     4. AES-256-GCM, a random 12-byte nonce, the AAD binding the record
 *        version and the public key, over the password padded to a multiple
 *        of 128 bytes (so the record does not tell the password's length).
 *
 * Opening re-derives the private key from the typed code, first checks that
 * it gives the stored public key (a wrong code stops there, before any
 * decryption), then runs the same ECDH and HKDF with the record's ephemeral
 * public key. A changed byte anywhere in the sealed part fails GCM.
 *
 * Nothing here logs, and no error carries a code, a key or a password.
 */

import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
  type KeyObject,
} from "node:crypto";
import { scryptAsync } from "@utils/scrypt-async.js";
import {
  RECOVERY_CODE_PREFIX,
  recoveryCodeDataFromBytes,
  recoveryCodeFromData,
} from "@shared/vault-recovery-code.js";

export const RECOVERY_RECORD_VERSION = 1;
export const RECOVERY_HKDF_INFO = "vex-vault-recovery-v1";

/** The vault's own scrypt standard (`CURRENT_KDF_PARAMS` in local-secret-vault). */
export const RECOVERY_KDF_PARAMS = { N: 131_072, r: 8, p: 1 } as const;
export const RECOVERY_SALT_BYTES = 16;
/** The lowest N a record may name (tests use it for speed; Vex writes 2^17). */
export const RECOVERY_KDF_MIN_N = 16_384;
/** The highest N a record may name: what the memory cap below allows. */
export const RECOVERY_KDF_MAX_N = 131_072;
/** 128 * N * r for N = 2^17 is 128 MiB; the vault uses the same 256 MiB cap. */
const KDF_MAXMEM_BYTES = 256 * 1024 * 1024;

const X25519_KEY_BYTES = 32;
const GCM_NONCE_BYTES = 12;
const GCM_TAG_BYTES = 16;
const PAD_BLOCK = 128;
/** DER headers for a raw 32-byte X25519 key (RFC 8410). */
const X25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b656e04220420", "hex");
const X25519_SPKI_PREFIX = Buffer.from("302a300506032b656e032100", "hex");

export interface RecoveryKdf {
  readonly salt: Buffer;
  readonly N: number;
  readonly r: number;
  readonly p: number;
}

export interface SealedRecoveryPassword {
  readonly ephemeralPublicKey: Buffer;
  readonly nonce: Buffer;
  readonly ciphertext: Buffer;
  readonly tag: Buffer;
}

export interface RecoveryKeyPair {
  readonly privateKey: KeyObject;
  readonly publicKey: Buffer;
}

/** Thrown when sealed bytes do not open: the wrong key, or a changed record. */
export class RecoveryUnsealError extends Error {
  constructor() {
    super("The recovery record could not be opened.");
    this.name = "RecoveryUnsealError";
  }
}

/** A new code: 130 bits from `crypto.randomBytes`, formatted with its checksum. */
export function generateRecoveryCode(random: (size: number) => Buffer = randomBytes): string {
  const bytes = random(17);
  try {
    return recoveryCodeFromData(recoveryCodeDataFromBytes(bytes));
  } finally {
    bytes.fill(0);
  }
}

export function newRecoveryKdf(params: { readonly N: number; readonly r: number; readonly p: number } = RECOVERY_KDF_PARAMS): RecoveryKdf {
  return { salt: randomBytes(RECOVERY_SALT_BYTES), N: params.N, r: params.r, p: params.p };
}

function rawPublicKey(key: KeyObject): Buffer {
  const der = key.export({ format: "der", type: "spki" });
  return Buffer.from(der.subarray(der.length - X25519_KEY_BYTES));
}

function publicKeyObject(raw: Buffer): KeyObject {
  if (raw.length !== X25519_KEY_BYTES) throw new RecoveryUnsealError();
  return createPublicKey({ key: Buffer.concat([X25519_SPKI_PREFIX, raw]), format: "der", type: "spki" });
}

/**
 * The keypair a code's canonical body (`parseRecoveryCode(...).body`) derives
 * under `kdf`. The scrypt output is wiped once it is a key object.
 */
export async function deriveRecoveryKeyPair(body: string, kdf: RecoveryKdf): Promise<RecoveryKeyPair> {
  const seed = await scryptAsync(`${RECOVERY_CODE_PREFIX}${body}`, kdf.salt, X25519_KEY_BYTES, {
    N: kdf.N,
    r: kdf.r,
    p: kdf.p,
    maxmem: KDF_MAXMEM_BYTES,
  });
  const der = Buffer.concat([X25519_PKCS8_PREFIX, seed]);
  try {
    const privateKey = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
    return { privateKey, publicKey: rawPublicKey(createPublicKey(privateKey)) };
  } finally {
    seed.fill(0);
    der.fill(0);
  }
}

/** Does `candidate` equal the stored public key? Constant time. */
export function samePublicKey(candidate: Buffer, stored: Buffer): boolean {
  return candidate.length === stored.length && timingSafeEqual(candidate, stored);
}

function aad(publicKey: Buffer): Buffer {
  return Buffer.concat([Buffer.from(`${RECOVERY_HKDF_INFO}:v${String(RECOVERY_RECORD_VERSION)}:`, "utf8"), publicKey]);
}

function aesKey(shared: Buffer, ephemeralPublicKey: Buffer, publicKey: Buffer): Buffer {
  return Buffer.from(
    hkdfSync("sha256", shared, Buffer.concat([ephemeralPublicKey, publicKey]), RECOVERY_HKDF_INFO, 32),
  );
}

/** The password as UTF-8 behind a 4-byte length, zero-padded to a multiple of 128 bytes. */
function pad(password: string): Buffer {
  const text = Buffer.from(password, "utf8");
  const total = Math.ceil((text.length + 4) / PAD_BLOCK) * PAD_BLOCK;
  const out = Buffer.alloc(total);
  out.writeUInt32BE(text.length, 0);
  text.copy(out, 4);
  text.fill(0);
  return out;
}

function unpad(padded: Buffer): string {
  if (padded.length < 4) throw new RecoveryUnsealError();
  const length = padded.readUInt32BE(0);
  if (length > padded.length - 4) throw new RecoveryUnsealError();
  return padded.subarray(4, 4 + length).toString("utf8");
}

/** Seal `password` to `publicKey` (the code's). Needs no code. */
export function sealRecoveryPassword(password: string, publicKey: Buffer): SealedRecoveryPassword {
  const recipient = publicKeyObject(publicKey);
  const ephemeral = generateKeyPairSync("x25519");
  const ephemeralPublicKey = rawPublicKey(ephemeral.publicKey);
  const shared = diffieHellman({ privateKey: ephemeral.privateKey, publicKey: recipient });
  const key = aesKey(shared, ephemeralPublicKey, publicKey);
  const nonce = randomBytes(GCM_NONCE_BYTES);
  const plain = pad(password);
  try {
    const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: GCM_TAG_BYTES });
    cipher.setAAD(aad(publicKey));
    const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
    return { ephemeralPublicKey, nonce, ciphertext, tag: cipher.getAuthTag() };
  } finally {
    shared.fill(0);
    key.fill(0);
    plain.fill(0);
  }
}

/** Open what was sealed to `keyPair.publicKey`. Throws {@link RecoveryUnsealError}. */
export function openRecoveryPassword(sealed: SealedRecoveryPassword, keyPair: RecoveryKeyPair): string {
  if (sealed.nonce.length !== GCM_NONCE_BYTES || sealed.tag.length !== GCM_TAG_BYTES) throw new RecoveryUnsealError();
  let shared: Buffer | null = null;
  let key: Buffer | null = null;
  let plain: Buffer | null = null;
  try {
    shared = diffieHellman({ privateKey: keyPair.privateKey, publicKey: publicKeyObject(sealed.ephemeralPublicKey) });
    key = aesKey(shared, sealed.ephemeralPublicKey, keyPair.publicKey);
    const decipher = createDecipheriv("aes-256-gcm", key, sealed.nonce, { authTagLength: GCM_TAG_BYTES });
    decipher.setAAD(aad(keyPair.publicKey));
    decipher.setAuthTag(sealed.tag);
    plain = Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]);
    return unpad(plain);
  } catch {
    throw new RecoveryUnsealError();
  } finally {
    shared?.fill(0);
    key?.fill(0);
    plain?.fill(0);
  }
}
