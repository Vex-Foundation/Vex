/**
 * Restoring ONE keystore file that was saved before the master password was
 * changed. With real keystore crypto (a fast stand-in KDF): the file opens
 * only with its own password, which the person supplies as the backup's
 * password; the key is then re-sealed with the CURRENT master password before
 * it is written, and the picked file is left untouched. Paths are a private
 * temp directory; config writes and the pre-restore backup are stubbed.
 */

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OLD = "old-test-passphrase-71";
const CURRENT = "new-test-passphrase-93";
const dir = mkdtempSync(join(tmpdir(), "vex-restore-old-password-"));
chmodSync(dir, 0o700);

vi.mock("../../../../../src/utils/scrypt-async.js", () => ({
  scryptAsync: (password: string, salt: Uint8Array, keylen: number, options: { N: number; r: number; p: number }) =>
    Promise.resolve(
      createHash("sha256")
        .update(password)
        .update(salt)
        .update(`${String(options.N)}:${String(options.r)}:${String(options.p)}`)
        .digest()
        .subarray(0, keylen),
    ),
}));

const registered: Array<[string, string]> = [];
vi.mock("@vex-lib/wallet.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@vex-lib/wallet.js")>();
  return {
    ...actual,
    KEYSTORE_FILE: join(dir, "keystore.json"),
    SOLANA_KEYSTORE_FILE: join(dir, "solana-keystore.json"),
    getPrimaryEvmAddress: () => null,
    getPrimarySolanaAddress: () => null,
    registerPrimaryLegacyWallet: (family: string, address: string) => {
      registered.push([family, address]);
    },
    autoBackup: () => Promise.resolve(null),
  };
});

const logged: unknown[][] = [];
vi.mock("../../logger/index.js", () => {
  const capture = (...args: unknown[]): void => {
    logged.push(args);
  };
  return { log: { info: capture, warn: capture, error: capture, debug: capture } };
});

const wallet = await import("@vex-lib/wallet.js");
const { restoreWalletFromFile } = await import("../wallet-restore.js");

const EVM_KEY: `0x${string}` = `0x${"ab".repeat(32)}`;
// A throwaway keypair made for this test (Solana checks the public half).
const { Keypair } = await import("@solana/web3.js");
const SOL_KEY = Keypair.generate().secretKey;

async function writeSource(name: string, keystore: unknown): Promise<string> {
  const path = join(dir, "picked", name);
  const { mkdirSync } = await import("node:fs");
  mkdirSync(join(dir, "picked"), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(keystore, null, 2), { mode: 0o600 });
  return path;
}

beforeEach(() => {
  registered.length = 0;
  logged.length = 0;
  rmSync(join(dir, "keystore.json"), { force: true });
  rmSync(join(dir, "solana-keystore.json"), { force: true });
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("restore one keystore file saved under the old master password", () => {
  it("is refused with the current password alone, and nothing is written", async () => {
    const source = await writeSource("evm-old.json", await wallet.encryptPrivateKey(EVM_KEY, OLD));
    const result = await restoreWalletFromFile({
      chain: "evm",
      sourcePath: source,
      password: CURRENT,
      confirmReplace: () => Promise.resolve(true),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("wallet.password_invalid");
    expect(() => readFileSync(join(dir, "keystore.json"))).toThrow();
    expect(registered).toEqual([]);
  });

  it("EVM: restores with the backup's password and re-seals the key under the current password", async () => {
    const source = await writeSource("evm-old-2.json", await wallet.encryptPrivateKey(EVM_KEY, OLD));
    const sourceBytes = readFileSync(source, "utf8");
    const result = await restoreWalletFromFile({
      chain: "evm",
      sourcePath: source,
      password: CURRENT,
      sourcePassword: OLD,
      confirmReplace: () => Promise.resolve(true),
    });
    expect(result.ok).toBe(true);
    const written = wallet.loadKeystoreFile(join(dir, "keystore.json"));
    expect(written).not.toBeNull();
    if (written !== null) {
      await expect(wallet.decryptPrivateKey(written, CURRENT)).resolves.toBe(EVM_KEY);
      await expect(wallet.decryptPrivateKey(written, OLD)).rejects.toThrow();
    }
    expect(readFileSync(source, "utf8")).toBe(sourceBytes);
    expect(registered).toEqual([["evm", wallet.privateKeyToAddress(EVM_KEY)]]);
    const text = JSON.stringify([result, logged]);
    expect(text).not.toContain(OLD);
    expect(text).not.toContain(CURRENT);
  });

  it("Solana: restores with the backup's password and re-seals the key under the current password", async () => {
    const source = await writeSource("sol-old.json", await wallet.encryptSolanaSecretKey(SOL_KEY, OLD));
    const result = await restoreWalletFromFile({
      chain: "solana",
      sourcePath: source,
      password: CURRENT,
      sourcePassword: OLD,
      confirmReplace: () => Promise.resolve(true),
    });
    expect(result.ok).toBe(true);
    const written = wallet.loadKeystoreFile(join(dir, "solana-keystore.json"));
    expect(written).not.toBeNull();
    if (written !== null) {
      const key = await wallet.decryptSolanaSecretKey(written, CURRENT);
      expect(Buffer.from(key).equals(Buffer.from(SOL_KEY))).toBe(true);
    }
  });

  it("a wrong backup password is refused and nothing is written", async () => {
    const source = await writeSource("evm-old-3.json", await wallet.encryptPrivateKey(EVM_KEY, OLD));
    const result = await restoreWalletFromFile({
      chain: "evm",
      sourcePath: source,
      password: CURRENT,
      sourcePassword: "not-the-backup-password",
      confirmReplace: () => Promise.resolve(true),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("wallet.password_invalid");
    expect(() => readFileSync(join(dir, "keystore.json"))).toThrow();
  });
});
