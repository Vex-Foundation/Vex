/**
 * Crash and failure injection for the master-password change.
 *
 * CRASH: one change runs to the end while a hook copies the whole directory
 * after every durable step, each copy being exactly what the disk held had
 * the process died there. Every copy is then "restarted": recovery runs with
 * the old password and, separately, with the new one, and afterwards every
 * file must be whole, consistent, and open with a password the user knows,
 * nothing lost. A crash in the middle of recovery itself is covered the same
 * way.
 *
 * FAILURE: the same steps throw in-process instead; the change must either
 * end with nothing changed (byte for byte) or be complete.
 *
 * The KDF is replaced here by a fast stand-in (SHA-256 of password, salt and
 * parameters) so the matrix runs in seconds. It is password-dependent like
 * scrypt, so a wrong password still fails AES-GCM; the change's logic is
 * independent of the KDF's cost. The real scrypt path is
 * `password-rekey-real-kdf.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("../../../utils/scrypt-async.js", () => ({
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

const { decryptContents, parseVaultFile } = await import("../../../lib/local-secret-vault/crypto.js");
const { decryptSecretBytes, validateKeystoreShape } = await import("../../../tools/wallet/keystore.js");
const { PasswordRekeyError, planRekeyTargets, recoverInterruptedRekey, rekeyFiles, REKEY_JOURNAL_NAME } =
  await import("../../../lib/password-rekey.js");
const fixture = await import("./rekey-fixture.js");

const { EVM_NAME, KEY_BYTES, NEW_PASSWORD, OLD_PASSWORD, OTHER_PASSWORD, SOL_NAME, VAULT_CONTENTS, VAULT_NAME } = fixture;
const TARGETS = [VAULT_NAME, EVM_NAME, SOL_NAME] as const;
const PASSWORDS = [OLD_PASSWORD, NEW_PASSWORD] as const;

let golden = "";
const scratch: string[] = [];
const snapshots: Array<{ readonly step: string; readonly dir: string }> = [];
/** The re-sealed bytes the full run produced, by file name. */
let sealedNew: Record<string, string> = {};
const originals: Record<string, string> = {};

function track(dir: string): string {
  scratch.push(dir);
  return dir;
}

function plan(dir: string) {
  return planRekeyTargets({
    vaultPath: join(dir, VAULT_NAME),
    walletKeystorePaths: [join(dir, EVM_NAME), join(dir, SOL_NAME)],
  });
}

function b64(dir: string, name: string): string {
  return readFileSync(join(dir, name)).toString("base64");
}

async function opens(dir: string, password: string): Promise<boolean> {
  try {
    const vault = await decryptContents(parseVaultFile(readFileSync(join(dir, VAULT_NAME), "utf8")), password);
    expect(vault.secrets).toEqual(VAULT_CONTENTS.secrets);
    expect(vault.extraSecrets).toEqual(VAULT_CONTENTS.extraSecrets);
  } catch {
    return false;
  }
  for (const name of [EVM_NAME, SOL_NAME]) {
    const parsed: unknown = JSON.parse(readFileSync(join(dir, name), "utf8"));
    const key = await decryptSecretBytes(validateKeystoreShape(parsed, name), password);
    expect(Buffer.from(key).equals(Buffer.from(KEY_BYTES[name] ?? []))).toBe(true);
  }
  return true;
}

/**
 * After a restart: every file is present and holds ONE password's version
 * (never a mix), every secret and key opens with that password, and the
 * other password opens nothing. Returns which password that is.
 */
async function assertWholeAndConsistent(dir: string): Promise<"old" | "new"> {
  const allOld = TARGETS.every((name) => b64(dir, name) === originals[name]);
  const allNew = TARGETS.every((name) => b64(dir, name) === sealedNew[name]);
  expect(allOld || allNew).toBe(true);
  const opener = allNew ? NEW_PASSWORD : OLD_PASSWORD;
  const other = allNew ? OLD_PASSWORD : NEW_PASSWORD;
  expect(await opens(dir, opener)).toBe(true);
  expect(await opens(dir, other)).toBe(false);
  return allNew ? "new" : "old";
}

/** For a change run on its own (fresh salts): every file opens with the new password only. */
async function assertOpensOnlyWithNew(dir: string): Promise<void> {
  expect(await opens(dir, NEW_PASSWORD)).toBe(true);
  expect(await opens(dir, OLD_PASSWORD)).toBe(false);
  for (const name of TARGETS) expect(b64(dir, name)).not.toBe(originals[name]);
}

function workingFiles(dir: string): string[] {
  return readdirSync(dir).filter((name) => name.includes(".rekey-") || name.startsWith(REKEY_JOURNAL_NAME));
}

/** What a restart with `typed` must end in, by the step the crash followed. */
function expectedAfterRestart(step: string, typed: string): { recovery: string; version: "old" | "new" } {
  const phase = step === "start" || step.startsWith("temp-written:") || step.startsWith("verified:")
    ? "prepare"
    : step === "committed" || step === "working-files-removed"
      ? "committed"
      : step === "journal-cleared"
        ? "done"
        : "committing";
  switch (phase) {
    case "prepare":
      return { recovery: "none", version: "old" };
    case "committing":
      return typed === NEW_PASSWORD ? { recovery: "finished", version: "new" } : { recovery: "undone", version: "old" };
    case "committed":
      return { recovery: "finished", version: "new" };
    default:
      return { recovery: "none", version: "new" };
  }
}

const EXPECTED_STEPS = [
  ...TARGETS.map((name) => `temp-written:${name}`),
  ...TARGETS.map((name) => `verified:${name}`),
  "journal-written",
  ...TARGETS.flatMap((name) => [`original-kept:${name}`, `renamed:${name}`]),
  "committed",
  "working-files-removed",
  "journal-cleared",
];

beforeAll(async () => {
  golden = track(fixture.makePrivateDir("vex-rekey-crash-golden-"));
  await fixture.buildFixture(golden, { keystores: [EVM_NAME, SOL_NAME] });
  for (const name of TARGETS) originals[name] = b64(golden, name);

  const run = track(fixture.copyDir(golden));
  snapshots.push({ step: "start", dir: track(fixture.copyDir(run)) });
  await rekeyFiles({
    dir: run,
    targets: plan(run),
    oldPassword: OLD_PASSWORD,
    newPassword: NEW_PASSWORD,
    afterStep: (step) => {
      snapshots.push({ step, dir: track(fixture.copyDir(run)) });
    },
  });
  sealedNew = Object.fromEntries(TARGETS.map((name) => [name, b64(run, name)]));
});

afterAll(() => {
  for (const dir of scratch) fixture.removeDir(dir);
});

describe("a crash after every step of the change", () => {
  it("the change passes through exactly the documented steps", () => {
    expect(snapshots.map((snapshot) => snapshot.step)).toEqual(["start", ...EXPECTED_STEPS]);
  });

  it("restarting with the old or the new password always ends with every key readable and nothing lost", async () => {
    let checked = 0;
    for (const snapshot of snapshots) {
      for (const typed of PASSWORDS) {
        const dir = track(fixture.copyDir(snapshot.dir));
        const outcome = await recoverInterruptedRekey({ dir, password: typed });
        const expected = expectedAfterRestart(snapshot.step, typed);
        expect({ step: snapshot.step, typed: typed === NEW_PASSWORD ? "new" : "old", kind: outcome.kind }).toEqual({
          step: snapshot.step,
          typed: typed === NEW_PASSWORD ? "new" : "old",
          kind: expected.recovery,
        });
        expect(await assertWholeAndConsistent(dir)).toBe(expected.version);
        // Recovery leaves no journal and no kept original behind. A `.new`
        // left by a crash before the journal is swept by the next change.
        expect(workingFiles(dir).filter((name) => !name.endsWith(".new"))).toEqual([]);
        if (expected.recovery !== "none") expect(workingFiles(dir)).toEqual([]);
        checked += 1;
      }
    }
    expect(checked).toBe(snapshots.length * 2);
  });

  it("a password that is neither changes nothing", async () => {
    const between = snapshots.find((snapshot) => snapshot.step === `renamed:${EVM_NAME}`);
    expect(between).toBeDefined();
    const dir = track(fixture.copyDir(between?.dir ?? golden));
    const before = fixture.dirImage(dir);
    await expect(recoverInterruptedRekey({ dir, password: OTHER_PASSWORD })).resolves.toEqual({ kind: "wrong_password" });
    expect(fixture.dirImage(dir)).toEqual(before);
  });

  it("a crash in the middle of recovery is itself recovered, with either password", async () => {
    const mid = snapshots.filter((snapshot) =>
      [`renamed:${VAULT_NAME}`, `original-kept:${EVM_NAME}`, `renamed:${EVM_NAME}`].includes(snapshot.step),
    );
    expect(mid).toHaveLength(3);
    for (const start of mid) {
      for (const first of PASSWORDS) {
        const run = track(fixture.copyDir(start.dir));
        const inner: string[] = [];
        await recoverInterruptedRekey({
          dir: run,
          password: first,
          afterStep: () => {
            inner.push(track(fixture.copyDir(run)));
          },
        });
        expect(inner.length).toBeGreaterThan(0);
        for (const crashed of inner) {
          for (const second of PASSWORDS) {
            const dir = track(fixture.copyDir(crashed));
            const outcome = await recoverInterruptedRekey({ dir, password: second });
            expect(outcome.kind).not.toBe("unsafe");
            const version = await assertWholeAndConsistent(dir);
            if (outcome.kind === "finished") expect(version).toBe("new");
            if (outcome.kind === "undone") expect(version).toBe("old");
          }
        }
      }
    }
  });

  it("a file changed outside the change stops recovery before anything moves", async () => {
    const between = snapshots.find((snapshot) => snapshot.step === `renamed:${VAULT_NAME}`);
    const dir = track(fixture.copyDir(between?.dir ?? golden));
    writeFileSync(join(dir, SOL_NAME), "{}");
    const before = fixture.dirImage(dir);
    for (const typed of PASSWORDS) {
      await expect(recoverInterruptedRekey({ dir, password: typed })).resolves.toEqual({ kind: "unsafe" });
      expect(fixture.dirImage(dir)).toEqual(before);
    }
  });
});

describe("a failure at every step, in process", () => {
  for (const failAt of EXPECTED_STEPS) {
    it(`throwing after ${failAt} leaves either nothing changed or the change complete`, async () => {
      const dir = track(fixture.copyDir(golden));
      const before = fixture.dirImage(dir);
      const outcome = await rekeyFiles({
        dir,
        targets: plan(dir),
        oldPassword: OLD_PASSWORD,
        newPassword: NEW_PASSWORD,
        afterStep: (step) => {
          if (step === failAt) throw new Error(`injected failure after ${step}`);
        },
      }).then(
        (result) => ({ ok: true as const, result }),
        (error: unknown) => ({ ok: false as const, error }),
      );

      const prepare = failAt.startsWith("temp-written:") || failAt.startsWith("verified:");
      const commit = failAt === "journal-written" || failAt.startsWith("original-kept:") || failAt.startsWith("renamed:");
      if (prepare || commit) {
        expect(outcome.ok).toBe(false);
        if (!outcome.ok) {
          expect(outcome.error).toBeInstanceOf(PasswordRekeyError);
          expect(outcome.error).toMatchObject({ code: prepare ? "prepare_failed" : "rolled_back" });
          const text = `${String(outcome.error)} ${JSON.stringify(outcome.error)}`;
          expect(text).not.toContain(OLD_PASSWORD);
          expect(text).not.toContain(NEW_PASSWORD);
        }
        // Nothing changed, byte for byte, and nothing extra left behind.
        expect(fixture.dirImage(dir)).toEqual(before);
        expect(await assertWholeAndConsistent(dir)).toBe("old");
        return;
      }

      // From the commit point on, the change stands.
      expect(outcome.ok).toBe(true);
      if (outcome.ok) {
        expect(outcome.result.rekeyed).toBe(3);
        expect(outcome.result.cleanupPending).toBe(failAt !== "committed");
      }
      await assertOpensOnlyWithNew(dir);
      // A pending clean-up is finished by the next unlock, whichever password is typed.
      await recoverInterruptedRekey({ dir, password: OLD_PASSWORD });
      expect(workingFiles(dir)).toEqual([]);
      await assertOpensOnlyWithNew(dir);
    });
  }
});

describe("refusals that change nothing", () => {
  it("a wallet keystore that does not open with the current password refuses the change", async () => {
    const dir = track(fixture.makePrivateDir("vex-rekey-foreign-"));
    await fixture.buildFixture(dir, { keystores: [EVM_NAME], foreignKeystores: [SOL_NAME] });
    const before = fixture.dirImage(dir);
    await expect(
      rekeyFiles({ dir, targets: plan(dir), oldPassword: OLD_PASSWORD, newPassword: NEW_PASSWORD }),
    ).rejects.toMatchObject({ code: "wallet_key_unreadable" });
    expect(fixture.dirImage(dir)).toEqual(before);
  });

  it("an unlisted keystore is re-sealed when it opens, and left byte for byte when it does not", async () => {
    const dir = track(fixture.makePrivateDir("vex-rekey-orphans-"));
    await fixture.buildFixture(dir, {
      keystores: [EVM_NAME, fixture.LEGACY_EVM_NAME],
      foreignKeystores: [fixture.LEGACY_SOL_NAME],
    });
    const foreign = b64(dir, fixture.LEGACY_SOL_NAME);
    const targets = planRekeyTargets({ vaultPath: join(dir, VAULT_NAME), walletKeystorePaths: [join(dir, EVM_NAME)] });
    expect(targets.map((target) => [target.path.slice(dir.length + 1), target.required])).toEqual([
      [VAULT_NAME, true],
      [EVM_NAME, true],
      [fixture.LEGACY_EVM_NAME, false],
      [fixture.LEGACY_SOL_NAME, false],
    ]);
    await expect(
      rekeyFiles({ dir, targets, oldPassword: OLD_PASSWORD, newPassword: NEW_PASSWORD }),
    ).resolves.toEqual({ rekeyed: 3, skipped: 1, cleanupPending: false });
    expect(b64(dir, fixture.LEGACY_SOL_NAME)).toBe(foreign);
    const legacy: unknown = JSON.parse(readFileSync(join(dir, fixture.LEGACY_EVM_NAME), "utf8"));
    const key = await decryptSecretBytes(validateKeystoreShape(legacy, "legacy"), NEW_PASSWORD);
    expect(Buffer.from(key).equals(Buffer.from(KEY_BYTES[fixture.LEGACY_EVM_NAME] ?? []))).toBe(true);
  });

  it("a removed wallet's keystore is never touched", () => {
    const dir = golden;
    const targets = planRekeyTargets({
      vaultPath: join(dir, VAULT_NAME),
      walletKeystorePaths: [join(dir, EVM_NAME)],
      excludedNames: new Set([SOL_NAME]),
    });
    expect(targets.map((target) => target.path.slice(dir.length + 1))).toEqual([VAULT_NAME, EVM_NAME]);
  });

  it("refuses while an earlier change's journal is waiting, and for a target outside the directory", async () => {
    const between = snapshots.find((snapshot) => snapshot.step === "journal-written");
    const dir = track(fixture.copyDir(between?.dir ?? golden));
    await expect(
      rekeyFiles({ dir, targets: plan(dir), oldPassword: OLD_PASSWORD, newPassword: NEW_PASSWORD }),
    ).rejects.toMatchObject({ code: "journal_present" });

    const elsewhere = track(fixture.copyDir(golden));
    await expect(
      rekeyFiles({
        dir: elsewhere,
        targets: [{ kind: "vault", path: join(golden, VAULT_NAME), required: true }],
        oldPassword: OLD_PASSWORD,
        newPassword: NEW_PASSWORD,
      }),
    ).rejects.toMatchObject({ code: "invalid_target" });
  });

  it("an original that changes while it is being re-sealed stops the change, and the copies are removed", async () => {
    const dir = track(fixture.copyDir(golden));
    await expect(
      rekeyFiles({
        dir,
        targets: plan(dir),
        oldPassword: OLD_PASSWORD,
        newPassword: NEW_PASSWORD,
        afterStep: (step) => {
          if (step === `verified:${SOL_NAME}`) writeFileSync(join(dir, EVM_NAME), readFileSync(join(golden, SOL_NAME)));
        },
      }),
    ).rejects.toMatchObject({ code: "changed_during_rekey" });
    expect(workingFiles(dir)).toEqual([]);
    expect(b64(dir, VAULT_NAME)).toBe(originals[VAULT_NAME]);
  });

  it("a `.new` left by a crash before the journal is swept by the next change", async () => {
    const early = snapshots.find((snapshot) => snapshot.step === `verified:${SOL_NAME}`);
    const dir = track(fixture.copyDir(early?.dir ?? golden));
    expect(workingFiles(dir).length).toBe(3);
    await expect(
      rekeyFiles({ dir, targets: plan(dir), oldPassword: OLD_PASSWORD, newPassword: NEW_PASSWORD }),
    ).resolves.toMatchObject({ rekeyed: 3 });
    expect(workingFiles(dir)).toEqual([]);
  });
});
