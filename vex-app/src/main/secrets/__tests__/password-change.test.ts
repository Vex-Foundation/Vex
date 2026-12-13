/**
 * Settings > Vault > Change password, end to end in main: the real session,
 * the real vault library and the real re-seal and recovery, on a private temp
 * directory holding a fake vault and fake EVM and Solana keystores.
 *
 * Mocked: the KDF (a fast password-dependent stand-in, so a wrong password
 * still fails AES-GCM; the real scrypt path is pinned in the root suite's
 * `password-rekey-real-kdf.test.ts`), the database question, the wallet
 * inventory, the audit writer, the logger, and the engine and Studio modules
 * a relock reaches. No real secret, keychain or app data is read.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const OLD = "old-test-passphrase-71";
const NEW = "new-test-passphrase-93";
const OTHER = "unrelated-test-passphrase-55";
const EVM = "wallet-evm_11111111-2222-4333-8444-555555555555.json";
const SOL = "wallet-sol_66666666-7777-4888-9999-aaaaaaaaaaaa.json";
const VAULT = "secrets.vault.json";
const KEYS: Readonly<Record<string, Uint8Array>> = {
  [EVM]: new Uint8Array(32).fill(0x11),
  [SOL]: new Uint8Array(64).fill(0x22),
};

const home = mkdtempSync(join(tmpdir(), "vex-password-change-"));
chmodSync(home, 0o700);
const configDir = join(home, "config");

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

vi.mock("../../paths/config-dir.js", () => ({
  ENV_FILE: join(configDir, ".env"),
  SECRETS_VAULT_FILE: join(configDir, VAULT),
}));

const logged: unknown[][] = [];
vi.mock("../../logger/index.js", () => {
  const capture = (...args: unknown[]): void => {
    logged.push(args);
  };
  return { log: { info: capture, warn: capture, error: capture, debug: capture } };
});

const audits: unknown[] = [];
vi.mock("../../audit-log/record-after-commit.js", () => ({
  recordAuditAfterCommit: (event: unknown) => {
    audits.push(event);
  },
}));

const biometricReplaced: string[] = [];
vi.mock("../biometric/index.js", () => ({
  replaceBiometricSecret: (newPassword: string) => {
    biometricReplaced.push(newPassword);
    return Promise.resolve();
  },
}));

const recoveryResealed: string[] = [];
vi.mock("../recovery/index.js", () => ({
  resealVaultRecovery: (newPassword: string) => {
    recoveryResealed.push(newPassword);
    return Promise.resolve();
  },
}));

let agentWork: "none" | "running" | "armed" | "approval" | "unverifiable" = "none";
vi.mock("../../database/mission-runs-db.js", () => ({
  passwordChangeAgentWork: () => Promise.resolve(agentWork),
}));

let removalRecords: Array<{ family: "evm" | "solana"; state: "removing" | "removed"; entry: { id: string } }> = [];
vi.mock("@vex-lib/wallet-removal.js", () => ({
  listWalletRemovalRecords: () => removalRecords,
}));

vi.mock("@tools/wallet/inventory.js", () => ({
  listWallets: (family: "evm" | "solana") =>
    family === "evm" ? [{ id: "evm_11111111-2222-4333-8444-555555555555" }] : [{ id: "sol_66666666-7777-4888-9999-aaaaaaaaaaaa" }],
  derivePath: (_family: "evm" | "solana", entry: { id: string }) => join(configDir, `wallet-${entry.id}.json`),
}));

/** Test seam over the re-seal: `null` runs the real one. */
let rekeyOverride: ((input: unknown) => Promise<unknown>) | null = null;
vi.mock("@vex-lib/password-rekey.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@vex-lib/password-rekey.js")>();
  return {
    ...actual,
    rekeyFiles: (input: Parameters<typeof actual.rekeyFiles>[0]) =>
      rekeyOverride === null ? actual.rekeyFiles(input) : rekeyOverride(input),
  };
});

vi.mock("@vex-agent/inference/registry.js", () => ({ resetProvider: vi.fn() }));
vi.mock("@vex-agent/engine/core/approval-runtime.js", () => ({
  advanceStudioDispatchGeneration: vi.fn().mockResolvedValue({ ok: true, generation: "2" }),
}));
vi.mock("../../studio/approval-refusals.js", () => ({
  refuseAllPendingStudioIntents: vi.fn().mockResolvedValue(0),
}));
vi.mock("../../studio/mcp-host.js", () => ({
  lockStudioMcpHost: vi.fn(),
  openStudioMcpAdmission: vi.fn(),
  startStudioMcpHost: () => Promise.resolve({ started: true, endpoint: "/tmp/not-in-this-test" }),
}));
vi.mock("../../studio/readiness.js", () => ({ requestStudioRuntimeRetry: vi.fn() }));
vi.mock("../../database/engine-db-readiness.js", () => ({
  ensureEngineDbUrl: () => Promise.resolve({ ok: true, data: undefined }),
}));

const { encryptContents, decryptContents, parseVaultFile } = await import("@vex-lib/local-secret-vault/crypto.js");
const { encryptSecretBytes, decryptSecretBytes, validateKeystoreShape } = await import("@tools/wallet/keystore.js");
// The real re-seal, not the seam above (which would call the override again).
const { PasswordRekeyError, rekeyFiles: realRekeyFiles, planRekeyTargets } =
  await vi.importActual<typeof import("@vex-lib/password-rekey.js")>("@vex-lib/password-rekey.js");
const { requireKeystorePassword } = await import("@utils/env.js");
const { trackInFlightSigning } = await import("@vex-agent/engine/core/in-flight-signing.js");
const { beginCriticalOp, CRITICAL_OP, __resetCriticalOpsForTests } = await import("../../updates/critical-ops.js");
const session = await import("../session.js");
const { checkUnlockAllowed, resetUnlockThrottle } = await import("../unlock-throttle.js");
const { changeMasterPassword, changeMasterPasswordAfterRecovery, PASSWORD_CHANGE_COPY, __resetPasswordChangeForTests } =
  await import("../password-change.js");

const VAULT_SECRETS = { JUPITER_API_KEY: "jup-test-not-a-real-key" };
const VAULT_EXTRAS = { "lighter-trading:core:7:3": "lighter-test-not-a-real-key" };

let golden = "";

function image(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of readdirSync(dir).sort()) out[name] = readFileSync(join(dir, name)).toString("base64");
  return out;
}

function resetConfigDir(from: string = golden): void {
  rmSync(configDir, { recursive: true, force: true });
  cpSync(from, configDir, { recursive: true });
  chmodSync(configDir, 0o700);
}

async function opensWith(password: string): Promise<boolean> {
  try {
    const vault = await decryptContents(parseVaultFile(readFileSync(join(configDir, VAULT), "utf8")), password);
    expect(vault.secrets).toEqual(VAULT_SECRETS);
    expect(vault.extraSecrets).toEqual(VAULT_EXTRAS);
  } catch {
    return false;
  }
  for (const name of [EVM, SOL]) {
    const parsed: unknown = JSON.parse(readFileSync(join(configDir, name), "utf8"));
    const key = await decryptSecretBytes(validateKeystoreShape(parsed, name), password);
    expect(Buffer.from(key).equals(Buffer.from(KEYS[name] ?? []))).toBe(true);
  }
  return true;
}

function expectNoPasswordAnywhere(...values: unknown[]): void {
  const text = JSON.stringify([values, logged, audits], (_key, value: unknown) =>
    value instanceof Error ? { name: value.name, message: value.message } : value,
  );
  for (const password of [OLD, NEW, OTHER]) expect(text).not.toContain(password);
}

beforeAll(async () => {
  golden = mkdtempSync(join(tmpdir(), "vex-password-change-golden-"));
  chmodSync(golden, 0o700);
  const vault = await encryptContents({ version: 1, secrets: VAULT_SECRETS, extraSecrets: VAULT_EXTRAS }, OLD);
  writeFileSync(join(golden, VAULT), `${JSON.stringify(vault, null, 2)}\n`, { mode: 0o600 });
  for (const name of [EVM, SOL]) {
    const keystore = await encryptSecretBytes(KEYS[name] ?? new Uint8Array(), OLD);
    writeFileSync(join(golden, name), JSON.stringify(keystore, null, 2), { mode: 0o600 });
  }
});

beforeEach(async () => {
  biometricReplaced.length = 0;
  recoveryResealed.length = 0;
  resetConfigDir();
  agentWork = "none";
  removalRecords = [];
  rekeyOverride = null;
  logged.length = 0;
  audits.length = 0;
  resetUnlockThrottle();
  __resetCriticalOpsForTests();
  __resetPasswordChangeForTests();
  const unlocked = await session.unlockSecretSession(OLD);
  expect(unlocked.ok).toBe(true);
});

afterEach(async () => {
  await session.lockSecretSession();
});

afterAll(() => {
  rmSync(home, { recursive: true, force: true });
  rmSync(golden, { recursive: true, force: true });
});

describe("change password: success", () => {
  it("re-seals the vault and every wallet keystore, keeps Vex unlocked under the new password, and records an audit row with no secret", async () => {
    const result = await changeMasterPassword({ currentPassword: OLD, newPassword: NEW }, "corr-1");
    expect(result).toEqual({ ok: true, data: { changed: true } });

    expect(await opensWith(NEW)).toBe(true);
    expect(await opensWith(OLD)).toBe(false);
    expect(Object.keys(image(configDir))).toEqual([EVM, SOL, VAULT].sort());

    expect(session.getSecretSessionStatus().unlocked).toBe(true);
    expect(requireKeystorePassword()).toBe(NEW);
    const held = session.requireUnlockedMasterPassword();
    expect(held.ok && held.data === NEW).toBe(true);
    // Vault reads after the change work with the held password.
    await expect(session.readUnlockedSecret("JUPITER_API_KEY")).resolves.toEqual({ ok: true, data: VAULT_SECRETS.JUPITER_API_KEY });

    expect(audits).toEqual([{ entityType: "vault_password", entityId: "vault", action: "changed", actor: "user" }]);
    // Touch ID / Windows Hello and the recovery code are re-sealed with the new password, once.
    expect(biometricReplaced).toEqual([NEW]);
    expect(recoveryResealed).toEqual([NEW]);
    expectNoPasswordAnywhere(result);

    // The next unlock takes the new password only.
    await session.lockSecretSession();
    const withOld = await session.unlockSecretSession(OLD);
    expect(withOld.ok).toBe(false);
    if (!withOld.ok) expect(withOld.error.code).toBe("wallet.password_invalid");
    expect((await session.unlockSecretSession(NEW)).ok).toBe(true);
  });
});

describe("change password: refusals change nothing", () => {
  it("a wrong current password is refused under the unlock throttle", async () => {
    const before = image(configDir);
    const result = await changeMasterPassword({ currentPassword: OTHER, newPassword: NEW }, "corr-2");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("wallet.password_invalid");
      expect(result.error.message).toBe(PASSWORD_CHANGE_COPY.wrong);
    }
    expect(image(configDir)).toEqual(before);
    expect(checkUnlockAllowed().allowed).toBe(false);

    const throttled = await changeMasterPassword({ currentPassword: OLD, newPassword: NEW }, "corr-3");
    expect(throttled.ok).toBe(false);
    if (!throttled.ok) expect(throttled.error.code).toBe("secrets.unlock_throttled");
    expect(image(configDir)).toEqual(before);
    expect(requireKeystorePassword()).toBe(OLD);
    expect(audits).toEqual([]);
    expect(biometricReplaced).toEqual([]);
    expect(recoveryResealed).toEqual([]);
    expectNoPasswordAnywhere(result, throttled);
  });

  it("a locked session and an unchanged password are refused", async () => {
    const before = image(configDir);
    const same = await changeMasterPassword({ currentPassword: OLD, newPassword: OLD }, "corr-4");
    expect(same.ok).toBe(false);
    if (!same.ok) expect(same.error.code).toBe("validation.invalid_input");
    await session.lockSecretSession();
    const locked = await changeMasterPassword({ currentPassword: OLD, newPassword: NEW }, "corr-5");
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.error.code).toBe("wallet.keystore_locked");
    expect(image(configDir)).toEqual(before);
  });

  const busyCases: Array<[string, string, () => (() => void) | void]> = [
    ["a running chat or mission turn", PASSWORD_CHANGE_COPY.running, () => { agentWork = "running"; }],
    ["an armed mission", PASSWORD_CHANGE_COPY.armed, () => { agentWork = "armed"; }],
    ["a waiting approval", PASSWORD_CHANGE_COPY.approval, () => { agentWork = "approval"; }],
    ["a database that cannot be asked", PASSWORD_CHANGE_COPY.unverifiable, () => { agentWork = "unverifiable"; }],
    ["a protected operation", PASSWORD_CHANGE_COPY.signing, () => beginCriticalOp(CRITICAL_OP.lighterLeverageChange)],
    [
      "a wallet being removed",
      PASSWORD_CHANGE_COPY.removing,
      () => {
        removalRecords = [{ family: "evm", state: "removing", entry: { id: "evm_99999999-2222-4333-8444-555555555555" } }];
      },
    ],
  ];
  for (const [label, sentence, arrange] of busyCases) {
    it(`is refused while there is ${label}`, async () => {
      const before = image(configDir);
      const release = arrange();
      const result = await changeMasterPassword({ currentPassword: OLD, newPassword: NEW }, "corr-busy");
      if (typeof release === "function") release();
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("secrets.change_busy");
        expect(result.error.message).toBe(sentence);
      }
      expect(image(configDir)).toEqual(before);
      expect(requireKeystorePassword()).toBe(OLD);
      expectNoPasswordAnywhere(result);
    });
  }

  it("is refused while a signature is in flight (a Lighter desk action, an agent tool)", async () => {
    const before = image(configDir);
    let finish: () => void = () => undefined;
    const signing = trackInFlightSigning("mutating_tool", () => new Promise<void>((resolve) => { finish = resolve; }));
    const result = await changeMasterPassword({ currentPassword: OLD, newPassword: NEW }, "corr-6");
    finish();
    await signing;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("secrets.change_busy");
      expect(result.error.message).toBe(PASSWORD_CHANGE_COPY.signing);
    }
    expect(image(configDir)).toEqual(before);
  });
});

describe("change password: the signing chokepoint is shut while files are re-sealed", () => {
  it("no key can be decrypted and no vault call can start mid-change, and new signing is refused", async () => {
    const seen: Array<{ keystore: string | null; vault: string; signing: string }> = [];
    rekeyOverride = async (input) => {
      let keystore: string | null;
      try {
        keystore = requireKeystorePassword();
      } catch {
        keystore = null;
      }
      const vault = session.requireUnlockedMasterPassword();
      const signing = await trackInFlightSigning("mutating_tool", () => Promise.resolve("ran")).catch(
        (cause: unknown) => (cause instanceof Error ? cause.name : "refused"),
      );
      seen.push({ keystore, vault: vault.ok ? "open" : vault.error.code, signing });
      return realRekeyFiles(input as Parameters<typeof realRekeyFiles>[0]);
    };
    const result = await changeMasterPassword({ currentPassword: OLD, newPassword: NEW }, "corr-7");
    expect(result.ok).toBe(true);
    expect(seen).toEqual([{ keystore: null, vault: "secrets.change_busy", signing: "SigningLockInProgressError" }]);
    expect(requireKeystorePassword()).toBe(NEW);
  });
});

describe("change password: a failure part way", () => {
  it("before the files move: nothing changes and Vex stays unlocked with the current password", async () => {
    const before = image(configDir);
    rekeyOverride = () => Promise.reject(new PasswordRekeyError("prepare_failed"));
    const result = await changeMasterPassword({ currentPassword: OLD, newPassword: NEW }, "corr-8");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("secrets.change_failed");
      expect(result.error.message).toBe(PASSWORD_CHANGE_COPY.nothingChanged);
    }
    expect(image(configDir)).toEqual(before);
    expect(session.getSecretSessionStatus().unlocked).toBe(true);
    expect(requireKeystorePassword()).toBe(OLD);
    expect(audits).toEqual([]);
  });

  it("after the files started to move: Vex locks, and the next unlock with either password ends with every key readable", async () => {
    // Leave the directory exactly as a crash after the vault's rename would.
    rekeyOverride = async (input) => {
      const typed = input as Parameters<typeof realRekeyFiles>[0];
      const crashed = mkdtempSync(join(tmpdir(), "vex-password-change-crash-"));
      await realRekeyFiles({
        ...typed,
        afterStep: (step) => {
          if (step === `renamed:${VAULT}`) cpSync(configDir, crashed, { recursive: true });
        },
      });
      resetConfigDir(crashed);
      rmSync(crashed, { recursive: true, force: true });
      throw new PasswordRekeyError("recovery_pending");
    };
    const result = await changeMasterPassword({ currentPassword: OLD, newPassword: NEW }, "corr-9");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("secrets.change_failed");
      expect(result.error.message).toBe(PASSWORD_CHANGE_COPY.lockedToFinish);
    }
    expect(session.getSecretSessionStatus().unlocked).toBe(false);
    const midway = mkdtempSync(join(tmpdir(), "vex-password-change-midway-"));
    cpSync(configDir, midway, { recursive: true });

    // A password that is neither: refused, nothing moves.
    const wrong = await session.unlockSecretSession(OTHER);
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.error.code).toBe("wallet.password_invalid");
    expect(image(configDir)).toEqual(image(midway));

    // The new password finishes the change.
    expect((await session.unlockSecretSession(NEW)).ok).toBe(true);
    expect(await opensWith(NEW)).toBe(true);
    expect(Object.keys(image(configDir))).toEqual([EVM, SOL, VAULT].sort());
    await session.lockSecretSession();

    // From the same midway state, the old password undoes it.
    resetConfigDir(midway);
    expect((await session.unlockSecretSession(OLD)).ok).toBe(true);
    expect(await opensWith(OLD)).toBe(true);
    expect(Object.keys(image(configDir))).toEqual([EVM, SOL, VAULT].sort());
    rmSync(midway, { recursive: true, force: true });
    expectNoPasswordAnywhere(result, wrong);
  });

  it("an interrupted change the unlock cannot finish safely is refused, and nothing is deleted", async () => {
    await session.lockSecretSession();
    const crashed = mkdtempSync(join(tmpdir(), "vex-password-change-unsafe-"));
    await realRekeyFiles({
      dir: configDir,
      targets: planRekeyTargets({ vaultPath: join(configDir, VAULT), walletKeystorePaths: [join(configDir, EVM), join(configDir, SOL)] }),
      oldPassword: OLD,
      newPassword: NEW,
      afterStep: (step) => {
        if (step === `renamed:${VAULT}`) cpSync(configDir, crashed, { recursive: true });
      },
    });
    resetConfigDir(crashed);
    rmSync(crashed, { recursive: true, force: true });
    writeFileSync(join(configDir, SOL), "{}");
    const before = image(configDir);
    for (const password of [OLD, NEW]) {
      const result = await session.unlockSecretSession(password);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("secrets.change_failed");
      expect(image(configDir)).toEqual(before);
    }
  });
});

describe("the recovered change: a new password after the recovery code opened the vault", () => {
  /** Lock, then open the vault the way `recover` does: held, with the password the code unsealed. */
  async function openWithRecoveryCode(): Promise<void> {
    await session.lockSecretSession();
    const opened = await session.unlockSecretSessionForRecovery(OLD);
    expect(opened.ok).toBe(true);
  }

  function signingPassword(): string | null {
    try {
      return requireKeystorePassword();
    } catch {
      return null;
    }
  }

  it("is refused unless the session was opened with the recovery code, and changes nothing", async () => {
    const before = image(configDir);
    const result = await changeMasterPasswordAfterRecovery(NEW, "corr-r1");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("permissions.denied");
      expect(result.error.message).toBe(PASSWORD_CHANGE_COPY.notRecovered);
    }
    await session.lockSecretSession();
    const locked = await changeMasterPasswordAfterRecovery(NEW, "corr-r2");
    expect(locked.ok).toBe(false);
    expect(image(configDir)).toEqual(before);
    expect(recoveryResealed).toEqual([]);
  });

  it("while held, the session is open but nothing can sign and no vault secret is handed out", async () => {
    await openWithRecoveryCode();
    expect(session.getSecretSessionStatus().unlocked).toBe(true);
    expect(session.isRecoveryHoldActive()).toBe(true);
    expect(signingPassword()).toBeNull();
    const vault = session.requireUnlockedMasterPassword();
    expect(vault.ok).toBe(false);
    if (!vault.ok) expect(vault.error.code).toBe("secrets.recovery_pending");
    const read = await session.readUnlockedSecret("JUPITER_API_KEY");
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.error.code).toBe("secrets.recovery_pending");
  });

  it("re-seals every file under the new password from the held one, seals Touch ID and the code again, then ends the hold", async () => {
    await openWithRecoveryCode();
    const result = await changeMasterPasswordAfterRecovery(NEW, "corr-r4");
    expect(result).toEqual({ ok: true, data: { changed: true } });
    expect(await opensWith(NEW)).toBe(true);
    expect(await opensWith(OLD)).toBe(false);
    expect(session.isRecoveryHoldActive()).toBe(false);
    expect(signingPassword()).toBe(NEW);
    expect(biometricReplaced).toEqual([NEW]);
    expect(recoveryResealed).toEqual([NEW]);
    expect(audits).toEqual([{ entityType: "vault_password", entityId: "vault", action: "changed", actor: "user" }]);
    expectNoPasswordAnywhere(result);
    // A second one is refused: the hold is over.
    const again = await changeMasterPasswordAfterRecovery("yet-another-passphrase-12", "corr-r5");
    expect(again.ok).toBe(false);
  });

  it("running work and an unchanged password hold it back, and the hold stays", async () => {
    await openWithRecoveryCode();
    agentWork = "running";
    const running = await changeMasterPasswordAfterRecovery(NEW, "corr-r6");
    expect(running.ok).toBe(false);
    if (!running.ok) expect(running.error.message).toBe(PASSWORD_CHANGE_COPY.running);
    agentWork = "none";
    const same = await changeMasterPasswordAfterRecovery(OLD, "corr-r7");
    expect(same.ok).toBe(false);
    if (!same.ok) expect(same.error.message).toBe(PASSWORD_CHANGE_COPY.same);
    expect(session.isRecoveryHoldActive()).toBe(true);
    expect(signingPassword()).toBeNull();
  });

  for (const work of ["approval", "armed"] as const) {
    it(`a ${work === "approval" ? "waiting approval" : "armed mission"} does not hold it back (the hold already stops it signing)`, async () => {
      await openWithRecoveryCode();
      agentWork = work;
      expect((await changeMasterPasswordAfterRecovery(NEW, `corr-${work}`)).ok).toBe(true);
      expect(signingPassword()).toBe(NEW);
    });
  }

  it("a lock ends the hold; a recovery unlock that fails leaves no hold behind", async () => {
    await openWithRecoveryCode();
    await session.lockSecretSession();
    expect(session.isRecoveryHoldActive()).toBe(false);
    const wrong = await session.unlockSecretSessionForRecovery(OTHER);
    expect(wrong.ok).toBe(false);
    expect((await session.unlockSecretSession(OLD)).ok).toBe(true);
    expect(session.isRecoveryHoldActive()).toBe(false);
    expect(signingPassword()).toBe(OLD);
    const already = await session.unlockSecretSessionForRecovery(OLD);
    expect(already.ok).toBe(false);
    expect(session.isRecoveryHoldActive()).toBe(false);
  });
});
