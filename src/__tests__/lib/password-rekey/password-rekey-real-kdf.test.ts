/**
 * The master-password change with the REAL KDF (scrypt N=2^17, AES-256-GCM):
 * the vault and EVM and Solana keystores are re-sealed, every secret and key
 * opens identically with the new password and no longer with the old one,
 * and a wrong current password changes nothing. The crash and failure matrix
 * runs in `password-rekey-crash.test.ts` over a fast stand-in KDF.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { decryptContents, parseVaultFile, CURRENT_KDF_PARAMS } from "../../../lib/local-secret-vault/crypto.js";
import { LocalSecretVaultError } from "../../../lib/local-secret-vault/status.js";
import { decryptSecretBytes, validateKeystoreShape } from "../../../tools/wallet/keystore.js";
import { PasswordRekeyError, planRekeyTargets, rekeyFiles } from "../../../lib/password-rekey.js";
import {
  EVM_NAME,
  KEY_BYTES,
  NEW_PASSWORD,
  OLD_PASSWORD,
  OTHER_PASSWORD,
  SOL_NAME,
  VAULT_CONTENTS,
  VAULT_NAME,
  buildFixture,
  copyDir,
  dirImage,
  makePrivateDir,
  removeDir,
} from "./rekey-fixture.js";

const SLOW = 180_000;
let golden = "";
const scratch: string[] = [];

function plan(dir: string) {
  return planRekeyTargets({
    vaultPath: join(dir, VAULT_NAME),
    walletKeystorePaths: [join(dir, EVM_NAME), join(dir, SOL_NAME)],
  });
}

function fresh(): string {
  const dir = copyDir(golden);
  scratch.push(dir);
  return dir;
}

async function openVault(dir: string, password: string) {
  return decryptContents(parseVaultFile(readFileSync(join(dir, VAULT_NAME), "utf8")), password);
}

async function openKeystore(dir: string, name: string, password: string): Promise<Uint8Array> {
  const parsed: unknown = JSON.parse(readFileSync(join(dir, name), "utf8"));
  return decryptSecretBytes(validateKeystoreShape(parsed, name), password);
}

beforeAll(async () => {
  golden = makePrivateDir("vex-rekey-golden-");
  await buildFixture(golden, { keystores: [EVM_NAME, SOL_NAME] });
}, SLOW);

afterAll(() => {
  for (const dir of [golden, ...scratch]) removeDir(dir);
});

describe("master password change with the real KDF", () => {
  it(
    "re-seals the vault and every keystore: all open identically with the new password and not with the old",
    async () => {
      const dir = fresh();
      const result = await rekeyFiles({
        dir,
        targets: plan(dir),
        oldPassword: OLD_PASSWORD,
        newPassword: NEW_PASSWORD,
      });
      expect(result).toEqual({ rekeyed: 3, skipped: 0, cleanupPending: false });

      // Only the three files remain: no journal, no working copies.
      expect(Object.keys(dirImage(dir))).toEqual([SOL_NAME, EVM_NAME, VAULT_NAME].sort());

      const vault = await openVault(dir, NEW_PASSWORD);
      expect(vault.secrets).toEqual(VAULT_CONTENTS.secrets);
      expect(vault.extraSecrets).toEqual(VAULT_CONTENTS.extraSecrets);
      await expect(openVault(dir, OLD_PASSWORD)).rejects.toMatchObject({ code: "invalid_password" });

      for (const name of [EVM_NAME, SOL_NAME]) {
        const key = await openKeystore(dir, name, NEW_PASSWORD);
        expect(Buffer.from(key).equals(Buffer.from(KEY_BYTES[name] ?? []))).toBe(true);
        await expect(openKeystore(dir, name, OLD_PASSWORD)).rejects.toThrow(/Decryption failed/);
      }

      // Fresh salts at the current KDF, never weaker; owner-only files.
      const before = parseVaultFile(readFileSync(join(golden, VAULT_NAME), "utf8"));
      const after = parseVaultFile(readFileSync(join(dir, VAULT_NAME), "utf8"));
      expect(after.kdf).toEqual(CURRENT_KDF_PARAMS);
      expect(after.salt).not.toBe(before.salt);
      for (const name of [EVM_NAME, SOL_NAME]) {
        const ks = JSON.parse(readFileSync(join(dir, name), "utf8")) as { kdf: { N: number }; salt: string };
        const old = JSON.parse(readFileSync(join(golden, name), "utf8")) as { salt: string };
        expect(ks.kdf.N).toBe(2 ** 17);
        expect(ks.salt).not.toBe(old.salt);
        if (process.platform !== "win32") expect(statSync(join(dir, name)).mode & 0o777).toBe(0o600);
      }
    },
    SLOW,
  );

  it(
    "a wrong current password changes nothing",
    async () => {
      const dir = fresh();
      const before = dirImage(dir);
      const failure = await rekeyFiles({
        dir,
        targets: plan(dir),
        oldPassword: OTHER_PASSWORD,
        newPassword: NEW_PASSWORD,
      }).then(
        () => null,
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(PasswordRekeyError);
      expect(failure).toMatchObject({ code: "vault_unreadable" });
      if (failure instanceof PasswordRekeyError) {
        expect(failure.cause).toBeInstanceOf(LocalSecretVaultError);
      }
      expect(dirImage(dir)).toEqual(before);
      await expect(openVault(dir, OLD_PASSWORD)).resolves.toMatchObject({ secrets: VAULT_CONTENTS.secrets });
    },
    SLOW,
  );
});
