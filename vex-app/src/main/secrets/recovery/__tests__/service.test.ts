/**
 * The recovery code's state machine on a private temp folder, with the real
 * sealing (scrypt at a test cost), the real record file and the real unlock
 * throttle. The vault and the session are stand-ins that know one password;
 * no real secret, keychain or app data is read.
 */

import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { err, ok, type Result } from "@shared/ipc/result.js";
import { RECOVERY_CODE_PARSE_COPY, recoveryCodeFromData } from "@shared/vault-recovery-code.js";
import { checkUnlockAllowed, recordUnlockFailure, recordUnlockSuccess, resetUnlockThrottle } from "../../unlock-throttle.js";
import { createVaultRecoveryService, VAULT_RECOVERY_COPY, type VaultRecoveryAuditEvent, type VaultRecoveryService } from "../service.js";

const OLD = "old-recovery-test-passphrase-41";
const NEW = "new-recovery-test-passphrase-87";
const FAST = { N: 16_384, r: 8, p: 1 } as const;

const home = mkdtempSync(join(tmpdir(), "vex-vault-recovery-"));
const recordFile = join(home, "config", "vault-recovery.json");

class WrongPassword extends Error {}

let vaultPassword = OLD;
let unlocked = true;
let held = false;
let unlockedWith: string[] = [];
let audits: VaultRecoveryAuditEvent[] = [];
let warnings: string[] = [];
let codes: string[] = [];
let service: VaultRecoveryService;

function makeService(overrides: { readonly generateCode?: () => string } = {}): VaultRecoveryService {
  return createVaultRecoveryService({
    recordFile,
    kdfParams: FAST,
    isSessionUnlocked: () => unlocked,
    isRecoveryHoldActive: () => held,
    sessionPassword: () => (unlocked && !held ? vaultPassword : null),
    verifyPassword: (password) => (password === vaultPassword ? Promise.resolve() : Promise.reject(new WrongPassword())),
    isWrongPassword: (cause) => cause instanceof WrongPassword,
    unlockForRecovery: (password): Promise<Result<{ readonly unlocked: true }>> => {
      unlockedWith.push(password);
      if (password !== vaultPassword) {
        return Promise.resolve(
          err({
            code: "wallet.password_invalid",
            domain: "wallet",
            message: "Master password is incorrect.",
            retryable: true,
            userActionable: true,
            redacted: true,
            correlationId: "test",
          }),
        );
      }
      unlocked = true;
      held = true;
      return Promise.resolve(ok({ unlocked: true }));
    },
    throttle: { check: checkUnlockAllowed, failure: recordUnlockFailure, success: recordUnlockSuccess },
    audit: (event) => audits.push(event),
    warn: (message) => warnings.push(message),
    ...(overrides.generateCode === undefined ? {} : { generateCode: overrides.generateCode }),
  });
}

async function makeCode(password = OLD): Promise<string> {
  const result = await service.create(password);
  if (!result.ok) throw new Error(`create refused: ${result.error.code}`);
  codes.push(result.data.code);
  return result.data.code;
}

function lockSession(): void {
  unlocked = false;
  held = false;
}

function recordText(): string {
  return readFileSync(recordFile, "utf8");
}

function otherCode(code: string): string {
  // A well-formed code (its checksum passes) that is not this one.
  const data = code.replace(/^VEXR-/, "").replaceAll("-", "").slice(0, 26);
  const changed = `${data.slice(0, 25)}${data[25] === "0" ? "1" : "0"}`;
  return recoveryCodeFromData(changed);
}

beforeEach(() => {
  rmSync(join(home, "config"), { recursive: true, force: true });
  vaultPassword = OLD;
  unlocked = true;
  held = false;
  unlockedWith = [];
  audits = [];
  warnings = [];
  codes = [];
  resetUnlockThrottle();
  service = makeService();
});

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
});

describe("making a code", () => {
  it("writes a private record holding only a public key and a seal, and returns the code once", async () => {
    expect(await service.status()).toEqual({ configured: false, lapsed: false });
    const code = await makeCode();
    expect(await service.status()).toEqual({ configured: true, lapsed: false });
    // POSIX mode bits mean nothing on win32 (a file reads back 0o666 there).
    if (process.platform !== "win32") expect(statSync(recordFile).mode & 0o777).toBe(0o600);
    const text = recordText();
    const json: unknown = JSON.parse(text);
    expect(Object.keys(json as Record<string, unknown>).sort()).toEqual(["kdf", "publicKey", "sealed", "version"]);
    // Neither the code (in any spelling) nor the password is in the file.
    const body = code.replace(/^VEXR-/, "").replaceAll("-", "");
    for (const secret of [code, body, body.toLowerCase(), OLD, Buffer.from(OLD).toString("base64")]) {
      expect(text).not.toContain(secret);
    }
    expect(audits).toEqual(["created"]);
    expect(warnings.join("\n")).not.toContain(OLD);
  });

  it("needs an unlocked, unheld session and the right password, under the unlock throttle", async () => {
    lockSession();
    const locked = await service.create(OLD);
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.error.code).toBe("wallet.keystore_locked");

    unlocked = true;
    held = true;
    const whileHeld = await service.create(OLD);
    expect(whileHeld.ok).toBe(false);
    if (!whileHeld.ok) expect(whileHeld.error.code).toBe("secrets.recovery_pending");

    held = false;
    const wrong = await service.create("not-the-password-at-all");
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) {
      expect(wrong.error.code).toBe("wallet.password_invalid");
      expect(wrong.error.message).toBe(VAULT_RECOVERY_COPY.wrongPassword);
    }
    expect(checkUnlockAllowed().allowed).toBe(false);
    const throttled = await service.create(OLD);
    expect(throttled.ok).toBe(false);
    if (!throttled.ok) expect(throttled.error.code).toBe("secrets.unlock_throttled");
    expect(existsSync(recordFile)).toBe(false);
    expect(audits).toEqual([]);
  });

  it("a new code replaces the record, and the old code stops working", async () => {
    const first = await makeCode();
    const second = await makeCode();
    expect(second).not.toBe(first);
    lockSession();
    const withOld = await service.recover(first);
    expect(withOld.ok).toBe(false);
    if (!withOld.ok) expect(withOld.error.message).toBe(VAULT_RECOVERY_COPY.wrongCode);
    resetUnlockThrottle();
    expect((await service.recover(second)).ok).toBe(true);
  });
});

describe("opening the vault with the code", () => {
  it("unlocks the session held with the sealed password, resets the throttle and records the opening", async () => {
    const code = await makeCode();
    lockSession();
    recordUnlockFailure();
    resetUnlockThrottle();
    const result = await service.recover(code.toLowerCase().replaceAll("-", " "));
    expect(result).toEqual({ ok: true, data: { mustSetNewPassword: true } });
    expect(unlockedWith).toEqual([OLD]);
    expect(held).toBe(true);
    expect(audits).toEqual(["created", "opened"]);
    expect(JSON.stringify(result)).not.toContain(OLD);
  });

  it("a wrong code advances the throttle, a throttled attempt is refused before anything runs, and the record stays", async () => {
    const code = await makeCode();
    const before = recordText();
    lockSession();
    const wrong = await service.recover(otherCode(code));
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) {
      expect(wrong.error.code).toBe("wallet.password_invalid");
      expect(wrong.error.message).toBe(VAULT_RECOVERY_COPY.wrongCode);
    }
    expect(checkUnlockAllowed().allowed).toBe(false);
    const throttled = await service.recover(code);
    expect(throttled.ok).toBe(false);
    if (!throttled.ok) {
      expect(throttled.error.code).toBe("secrets.unlock_throttled");
      expect(throttled.error.retryAfterMs).toBeGreaterThan(0);
    }
    expect(unlockedWith).toEqual([]);
    expect(recordText()).toBe(before);
  });

  it("a typo or a pasted seed phrase is refused before the KDF, and the throttle does not hear of it", async () => {
    const code = await makeCode();
    lockSession();
    const typo = `${code.slice(0, -1)}${code.endsWith("0") ? "1" : "0"}`;
    const typoResult = await service.recover(typo);
    expect(typoResult.ok).toBe(false);
    if (!typoResult.ok) {
      expect(typoResult.error.code).toBe("validation.invalid_input");
      expect(typoResult.error.message).toBe(RECOVERY_CODE_PARSE_COPY.checksum);
    }
    const phrase = await service.recover("abandon ability able about above absent absorb abstract absurd abuse access accident");
    expect(phrase.ok).toBe(false);
    if (!phrase.ok) expect(phrase.error.message).toBe(RECOVERY_CODE_PARSE_COPY.seed_phrase);
    expect(checkUnlockAllowed().allowed).toBe(true);
    expect(unlockedWith).toEqual([]);
  });

  it("a record whose password no longer opens the vault says so, does not count as a guess, and is kept", async () => {
    const code = await makeCode();
    const before = recordText();
    vaultPassword = "changed-elsewhere-passphrase-2";
    lockSession();
    const stale = await service.recover(code);
    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.error.code).toBe("secrets.recovery_failed");
      expect(stale.error.message).toBe(VAULT_RECOVERY_COPY.stale);
    }
    expect(checkUnlockAllowed().allowed).toBe(true);
    expect(recordText()).toBe(before);
    expect(held).toBe(false);
  });

  it("a tampered record fails without unlocking, and is not counted as a guess", async () => {
    const code = await makeCode();
    const json = JSON.parse(recordText()) as { sealed: { ciphertext: string } };
    const bytes = Buffer.from(json.sealed.ciphertext, "base64");
    bytes[0] = (bytes[0] ?? 0) ^ 0xff;
    json.sealed.ciphertext = bytes.toString("base64");
    writeFileSync(recordFile, JSON.stringify(json));
    lockSession();
    const result = await service.recover(code);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toBe(VAULT_RECOVERY_COPY.damaged);
    expect(unlockedWith).toEqual([]);
    expect(checkUnlockAllowed().allowed).toBe(true);

    // A record with an out-of-range cost is not read at all.
    const giant = JSON.parse(recordText()) as { kdf: { N: number } };
    giant.kdf.N = 1_048_576;
    writeFileSync(recordFile, JSON.stringify(giant));
    expect(await service.status()).toEqual({ configured: false, lapsed: true });
  });

  it("is refused while Vex is unlocked, and says when no code is set up", async () => {
    const unlockedRefusal = await service.recover(recoveryCodeFromData("0".repeat(26)));
    expect(unlockedRefusal.ok).toBe(false);
    if (!unlockedRefusal.ok) expect(unlockedRefusal.error.code).toBe("permissions.denied");
    lockSession();
    const none = await service.recover(recoveryCodeFromData("0".repeat(26)));
    expect(none.ok).toBe(false);
    if (!none.ok) {
      expect(none.error.code).toBe("secrets.recovery_failed");
      expect(none.error.message).toBe(VAULT_RECOVERY_COPY.none);
    }
  });
});

describe("a password change seals the new password to the same code", () => {
  it("after the re-seal the code opens the new password, not the old", async () => {
    const code = await makeCode();
    const publicKeyBefore = (JSON.parse(recordText()) as { publicKey: string }).publicKey;
    vaultPassword = NEW;
    await service.reseal(NEW);
    const text = recordText();
    expect((JSON.parse(text) as { publicKey: string }).publicKey).toBe(publicKeyBefore);
    for (const secret of [NEW, OLD, code]) expect(text).not.toContain(secret);
    lockSession();
    expect((await service.recover(code)).ok).toBe(true);
    expect(unlockedWith).toEqual([NEW]);
  });

  it("does nothing when no code is set up", async () => {
    await service.reseal(NEW);
    expect(existsSync(recordFile)).toBe(false);
    expect(await service.status()).toEqual({ configured: false, lapsed: false });
  });

  it("a re-seal that fails removes the sealed password: the code lapses and the status says a new one is needed", async () => {
    const code = await makeCode();
    // A record whose public key cannot be sealed to (the wrong length) fails the seal.
    const broken = JSON.parse(recordText()) as { publicKey: string };
    broken.publicKey = Buffer.alloc(32, 0).toString("base64");
    writeFileSync(recordFile, JSON.stringify(broken));
    await service.reseal(NEW);
    const text = recordText();
    expect(JSON.parse(text)).toEqual({ version: 1, lapsed: true });
    expect(await service.status()).toEqual({ configured: false, lapsed: true });
    expect(warnings.some((line) => line.includes("the code lapses"))).toBe(true);
    lockSession();
    const result = await service.recover(code);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toBe(VAULT_RECOVERY_COPY.none);
    // Making a new code clears the lapse.
    unlocked = true;
    vaultPassword = OLD;
    await makeCode();
    expect(await service.status()).toEqual({ configured: true, lapsed: false });
  });
});

describe("set up a new vault", () => {
  it("deletes the record, and is safe when there is none", async () => {
    await makeCode();
    await service.clear();
    expect(existsSync(recordFile)).toBe(false);
    await service.clear();
    expect(await service.status()).toEqual({ configured: false, lapsed: false });
  });
});
