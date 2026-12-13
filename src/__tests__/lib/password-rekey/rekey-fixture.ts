/**
 * Fixture for the master-password change tests: a private temp directory
 * holding a secret vault and wallet keystores, all sealed with the same
 * test password by the app's own encryptors. Every secret here is a fake,
 * fixed test value; nothing reads the user's config directory or keychain.
 */

import { chmodSync, cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encryptContents } from "../../../lib/local-secret-vault/crypto.js";
import type { LocalSecretVaultContents } from "../../../lib/local-secret-vault/status.js";
import { encryptSecretBytes } from "../../../tools/wallet/keystore.js";

export const OLD_PASSWORD = "old-test-passphrase-71";
export const NEW_PASSWORD = "new-test-passphrase-93";
export const OTHER_PASSWORD = "unrelated-test-passphrase-55";

export const VAULT_NAME = "secrets.vault.json";
export const EVM_NAME = "wallet-evm_11111111-2222-4333-8444-555555555555.json";
export const SOL_NAME = "wallet-sol_66666666-7777-4888-9999-aaaaaaaaaaaa.json";
export const LEGACY_EVM_NAME = "keystore.json";
export const LEGACY_SOL_NAME = "solana-keystore.json";

/** Fake vault contents: known keys, and unknown ones (Lighter key, MCP token) kept as extras. */
export const VAULT_CONTENTS: LocalSecretVaultContents = {
  version: 1,
  secrets: {
    OPENROUTER_API_KEY: "sk-or-test-not-a-real-key",
    JUPITER_API_KEY: "jup-test-not-a-real-key",
  },
  extraSecrets: {
    "lighter-trading:core:7:3": "lighter-test-not-a-real-key",
    "user-mcp-token:0f0f0f0f-1111-4222-8333-444444444444": "mcp-test-not-a-real-token",
  },
};

/** Fixed fake key bytes, never a real wallet. */
export const KEY_BYTES: Readonly<Record<string, Uint8Array>> = {
  [EVM_NAME]: new Uint8Array(32).fill(0x11),
  [SOL_NAME]: new Uint8Array(64).fill(0x22),
  [LEGACY_EVM_NAME]: new Uint8Array(32).fill(0x33),
  [LEGACY_SOL_NAME]: new Uint8Array(64).fill(0x44),
};

export interface FixtureOptions {
  /** Keystore names to write, sealed with OLD_PASSWORD. */
  readonly keystores: ReadonlyArray<string>;
  /** Keystore names to write sealed with OTHER_PASSWORD (a file no current password opens). */
  readonly foreignKeystores?: ReadonlyArray<string>;
}

export function makePrivateDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  chmodSync(dir, 0o700);
  return dir;
}

export async function buildFixture(dir: string, options: FixtureOptions): Promise<void> {
  const vault = await encryptContents(VAULT_CONTENTS, OLD_PASSWORD);
  writeFileSync(join(dir, VAULT_NAME), `${JSON.stringify(vault, null, 2)}\n`, { mode: 0o600 });
  for (const [names, password] of [
    [options.keystores, OLD_PASSWORD],
    [options.foreignKeystores ?? [], OTHER_PASSWORD],
  ] as const) {
    for (const name of names) {
      const bytes = KEY_BYTES[name];
      if (bytes === undefined) throw new Error(`no fixture key for ${name}`);
      const keystore = await encryptSecretBytes(bytes, password);
      writeFileSync(join(dir, name), JSON.stringify(keystore, null, 2), { mode: 0o600 });
    }
  }
}

/** Copy every file of `from` into a fresh private directory (a "disk image" at that moment). */
export function copyDir(from: string, prefix = "vex-rekey-copy-"): string {
  const to = makePrivateDir(prefix);
  for (const name of readdirSync(from)) cpSync(join(from, name), join(to, name));
  return to;
}

/** Every file name and its bytes, for exact before/after comparison. */
export function dirImage(dir: string): Record<string, string> {
  const image: Record<string, string> = {};
  for (const name of readdirSync(dir).sort()) {
    image[name] = readFileSync(join(dir, name)).toString("base64");
  }
  return image;
}

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}
