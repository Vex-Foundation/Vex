/**
 * How each kind of file the master password protects is opened and sealed
 * again, using the very functions the app reads and writes them with:
 *
 *   - the secret vault (`secrets.vault.json`): `parseVaultFile` and
 *     `decryptContents` / `encryptContents`, so known AND unknown
 *     (`extraSecrets`, e.g. Lighter trading keys and MCP tokens) entries are
 *     carried over, sealed at `CURRENT_KDF_PARAMS` under a fresh salt;
 *   - a wallet keystore (EVM or Solana, legacy or per-wallet): its shape check
 *     and `decryptSecretBytes` / `encryptSecretBytes`, a fresh salt and IV at
 *     the keystore's own current KDF.
 *
 * The plaintext lives only in memory, is compared byte for byte (the vault:
 * every key and value) and is zeroed where the runtime allows it (keystore
 * bytes). Nothing here logs or returns a secret in an error.
 */

import {
  decryptContents,
  encryptContents,
  parseVaultFile,
} from "../local-secret-vault/crypto.js";
import type { LocalSecretVaultContents } from "../local-secret-vault/status.js";
import {
  decryptSecretBytes,
  encryptSecretBytes,
  validateKeystoreShape,
} from "../../tools/wallet/keystore.js";

export type RekeyTargetKind = "vault" | "keystore";

export interface RekeyCodec<P> {
  /** Open `raw` with `password`; throws when the password does not open it. */
  readonly open: (raw: Buffer, password: string) => Promise<P>;
  /** Seal `plain` with `password` under a fresh salt and IV. */
  readonly seal: (plain: P, password: string) => Promise<Buffer>;
  /** Byte-for-byte equality of two opened plaintexts. */
  readonly same: (left: P, right: P) => boolean;
  /** Best-effort zeroing of an opened plaintext. */
  readonly wipe: (plain: P) => void;
}

/** Every secret (known and unknown keys), as one canonical, ordered list. */
function vaultEntries(contents: LocalSecretVaultContents): string {
  const merged: Record<string, string> = {};
  for (const [key, value] of Object.entries(contents.secrets)) {
    if (typeof value === "string") merged[key] = value;
  }
  for (const [key, value] of Object.entries(contents.extraSecrets ?? {})) {
    merged[key] = value;
  }
  return JSON.stringify(Object.keys(merged).sort().map((key) => [key, merged[key]]));
}

export const vaultCodec: RekeyCodec<LocalSecretVaultContents> = {
  open: (raw, password) => decryptContents(parseVaultFile(raw.toString("utf8")), password),
  seal: async (plain, password) =>
    // The same text `atomicWriteJson` writes for a vault.
    Buffer.from(`${JSON.stringify(await encryptContents(plain, password), null, 2)}\n`, "utf8"),
  same: (left, right) => left.version === right.version && vaultEntries(left) === vaultEntries(right),
  wipe: () => undefined,
};

export const keystoreCodec: RekeyCodec<Uint8Array> = {
  open: (raw, password) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString("utf8"));
    } catch {
      throw new Error("The keystore is not valid JSON.");
    }
    return decryptSecretBytes(validateKeystoreShape(parsed, "keystore"), password);
  },
  seal: async (plain, password) =>
    // The same text `saveKeystoreFile` writes for a keystore.
    Buffer.from(JSON.stringify(await encryptSecretBytes(plain, password), null, 2), "utf8"),
  same: (left, right) => Buffer.compare(left, right) === 0,
  wipe: (plain) => plain.fill(0),
};
