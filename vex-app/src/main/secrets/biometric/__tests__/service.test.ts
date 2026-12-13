/**
 * The Touch ID / Windows Hello state machine, with the OS behind a fake
 * backend. The real Secure Enclave round trip is `pnpm probe:biometric`
 * (no prompt) and the owner's live check (a finger); these tests own the
 * policy: opt-in, the restart rule, the five-attempt fallback, fingerprints
 * changed, reset, and that the password never leaves the sealed path.
 */

import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { err, ok, type Result } from "@shared/ipc/result.js";
import type { BiometricBackend, BiometricOutcome } from "../backend.js";
import type { BiometricNativeCode, NativeBiometricStatus } from "../native.js";
import {
  BIOMETRIC_MAX_ATTEMPTS,
  createBiometricUnlockService,
  type BackendLoad,
  type BiometricAuditEvent,
  type BiometricServiceDeps,
} from "../service.js";
import { writeBiometricSettings } from "../settings-file.js";

const PASSWORD = "correct horse battery staple SENTINEL-7f3a";
const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

class WrongPassword extends Error {}

interface FakeBackend extends BiometricBackend {
  probeResult: NativeBiometricStatus;
  sealed: string | null;
  nextOpen: Array<BiometricNativeCode | "ok">;
  enrollCode: BiometricNativeCode | null;
  replaceCode: BiometricNativeCode | null;
  readonly calls: string[];
}

function fakeBackend(kind: "touch_id" | "windows_hello" = "touch_id"): FakeBackend {
  const backend: FakeBackend = {
    kind,
    probeResult: { available: true, reason: null, kind, stateHash: HASH_A },
    sealed: null,
    nextOpen: [],
    enrollCode: null,
    replaceCode: null,
    calls: [],
    probe: async () => backend.probeResult,
    enroll: async (secret) => {
      backend.calls.push("enroll");
      if (backend.enrollCode !== null) return { ok: false, code: backend.enrollCode };
      backend.sealed = secret;
      return { ok: true, value: undefined };
    },
    rearm: (secret): BiometricOutcome<void> => {
      backend.calls.push("rearm");
      backend.sealed = secret;
      return { ok: true, value: undefined };
    },
    replace: async (secret) => {
      backend.calls.push("replace");
      if (backend.replaceCode !== null) return { ok: false, code: backend.replaceCode };
      backend.sealed = secret;
      return { ok: true, value: undefined };
    },
    armed: async () => backend.sealed !== null,
    open: async (): Promise<BiometricOutcome<string>> => {
      backend.calls.push("open");
      const next = backend.nextOpen.shift() ?? "ok";
      if (next !== "ok") return { ok: false, code: next };
      if (backend.sealed === null) return { ok: false, code: "unavailable" };
      const secret = backend.sealed;
      // Like the Secure Enclave seal: one touch, one use.
      backend.sealed = null;
      return { ok: true, value: secret };
    },
    forget: async () => {
      backend.calls.push("forget");
      backend.sealed = null;
    },
  };
  return backend;
}

let dir: string;
let settingsFile: string;
let sessionUnlocked: boolean;
let audits: BiometricAuditEvent[];
let warnings: string[];
let unlockSession: Mock<(password: string) => Promise<Result<{ readonly unlocked: true }>>>;
let throttle: { allowed: boolean; failures: number; successes: number };

function deps(load: BackendLoad, overrides: Partial<BiometricServiceDeps> = {}): BiometricServiceDeps {
  return {
    loadBackend: () => load,
    canPrompt: () => true,
    settingsFile,
    isSessionUnlocked: () => sessionUnlocked,
    verifyPassword: async (password) => {
      if (password !== PASSWORD) throw new WrongPassword("invalid");
    },
    isWrongPassword: (cause) => cause instanceof WrongPassword,
    unlockSession,
    throttle: {
      check: () => (throttle.allowed ? { allowed: true } : { allowed: false, retryAfterMs: 4_000 }),
      failure: () => {
        throttle.failures += 1;
      },
      success: () => {
        throttle.successes += 1;
      },
    },
    audit: (event) => audits.push(event),
    warn: (message) => warnings.push(message),
    ...overrides,
  };
}

function settingsOnDisk(): string {
  return existsSync(settingsFile) ? readFileSync(settingsFile, "utf8") : "";
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "vex-biometric-"));
  settingsFile = path.join(dir, "biometric-unlock.json");
  sessionUnlocked = true;
  audits = [];
  warnings = [];
  throttle = { allowed: true, failures: 0, successes: 0 };
  unlockSession = vi.fn(async (password: string) => {
    if (password !== PASSWORD) {
      return err({
        code: "wallet.password_invalid",
        domain: "wallet",
        message: "Master password is incorrect.",
        retryable: true,
        userActionable: true,
        redacted: true,
        correlationId: "t",
      });
    }
    sessionUnlocked = true;
    return ok({ unlocked: true as const });
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function enabledService(backend = fakeBackend()) {
  const service = createBiometricUnlockService(deps({ ok: true, backend }));
  const result = await service.enable(PASSWORD);
  expect(result.ok && result.data.outcome).toBe("enabled");
  return { service, backend };
}

describe("what is offered", () => {
  it("offers nothing on Linux (the addon is not offered there)", async () => {
    const service = createBiometricUnlockService(deps({ ok: false, reason: "not_offered", kind: null }));
    const status = await service.status();
    expect(status).toMatchObject({ offered: false, kind: null, enabled: false, state: "off" });
  });

  it("offers nothing on a Mac or PC with no biometric sensor", async () => {
    const backend = fakeBackend();
    backend.probeResult = { available: false, reason: "no_biometry", kind: "touch_id", stateHash: null };
    const status = await createBiometricUnlockService(deps({ ok: true, backend })).status();
    expect(status.offered).toBe(false);
  });

  it("says a build without the addon needs the installed app", async () => {
    const service = createBiometricUnlockService(deps({ ok: false, reason: "not_built", kind: "touch_id" }));
    expect(await service.status()).toMatchObject({
      offered: true,
      kind: "touch_id",
      availability: "needs_installed_app",
      state: "off",
    });
  });

  it("is not available when Electron says the Mac cannot show the Touch ID sheet", async () => {
    const service = createBiometricUnlockService(deps({ ok: true, backend: fakeBackend() }, { canPrompt: () => false }));
    expect((await service.status()).availability).toBe("unavailable");
  });

  it("reports a sensor with no finger enrolled as not_enrolled", async () => {
    const backend = fakeBackend();
    backend.probeResult = { available: false, reason: "not_enrolled", kind: "touch_id", stateHash: null };
    const status = await createBiometricUnlockService(deps({ ok: true, backend })).status();
    expect(status).toMatchObject({ offered: true, availability: "not_enrolled", state: "off" });
  });
});

describe("turning it on and off", () => {
  it("verifies the password, enrolls, records the choice without the password, and audits", async () => {
    const { service, backend } = await enabledService();
    expect(backend.calls).toEqual(["enroll"]);
    expect(throttle.successes).toBe(1);
    expect(await service.status()).toMatchObject({ enabled: true, state: "ready", notice: null });
    expect(JSON.parse(settingsOnDisk())).toEqual({
      version: 1,
      enabled: true,
      kind: "touch_id",
      stateHash: HASH_A,
      notice: null,
    });
    if (process.platform !== "win32") expect(statSync(settingsFile).mode & 0o777).toBe(0o600);
    expect(audits).toEqual([{ kind: "touch_id", action: "enabled", actor: "user" }]);
  });

  it("refuses while the vault is locked", async () => {
    sessionUnlocked = false;
    const backend = fakeBackend();
    const result = await createBiometricUnlockService(deps({ ok: true, backend })).enable(PASSWORD);
    expect(result.ok ? null : result.error.code).toBe("wallet.keystore_locked");
    expect(backend.calls).toEqual([]);
  });

  it("refuses a wrong password and advances the unlock throttle", async () => {
    const backend = fakeBackend();
    const result = await createBiometricUnlockService(deps({ ok: true, backend })).enable("wrong password 123");
    expect(result.ok ? null : result.error.code).toBe("wallet.password_invalid");
    expect(throttle.failures).toBe(1);
    expect(backend.calls).toEqual([]);
  });

  it("honours a throttle window already running", async () => {
    throttle.allowed = false;
    const backend = fakeBackend();
    const result = await createBiometricUnlockService(deps({ ok: true, backend })).enable(PASSWORD);
    expect(result.ok ? null : result.error.code).toBe("secrets.unlock_throttled");
    expect(backend.calls).toEqual([]);
  });

  it("stays off and forgets the seal when the touch is cancelled", async () => {
    const backend = fakeBackend();
    backend.enrollCode = "cancelled";
    const service = createBiometricUnlockService(deps({ ok: true, backend }));
    const result = await service.enable(PASSWORD);
    expect(result.ok && result.data.outcome).toBe("cancelled");
    expect(backend.calls).toEqual(["enroll", "forget"]);
    expect((await service.status()).enabled).toBe(false);
    expect(audits).toEqual([]);
  });

  it("never stores anything weaker when the OS cannot do it", async () => {
    const backend = fakeBackend();
    backend.probeResult = { available: false, reason: "lockout", kind: "touch_id", stateHash: HASH_A };
    const service = createBiometricUnlockService(deps({ ok: true, backend }));
    const result = await service.enable(PASSWORD);
    expect(result.ok && result.data.outcome).toBe("failed");
    expect(backend.calls).toEqual([]);
    expect(settingsOnDisk()).toBe("");
  });

  it("turning it off forgets the sealed secret and audits", async () => {
    const { service, backend } = await enabledService();
    const status = await service.disable();
    expect(backend.calls).toContain("forget");
    expect(backend.sealed).toBeNull();
    expect(status).toMatchObject({ enabled: false, state: "off" });
    expect(audits.at(-1)).toEqual({ kind: "touch_id", action: "disabled", actor: "user" });
  });
});

describe("the password once after each launch", () => {
  it("does not offer a touch after a fresh launch until the password is typed", async () => {
    await writeBiometricSettings(settingsFile, {
      version: 1,
      enabled: true,
      kind: "touch_id",
      stateHash: HASH_A,
      notice: null,
    });
    sessionUnlocked = false;
    const backend = fakeBackend();
    const service = createBiometricUnlockService(deps({ ok: true, backend }));
    expect((await service.status()).state).toBe("needs_password");

    const attempt = await service.unlock();
    expect(attempt.ok && attempt.data.outcome).toBe("fallback");
    expect(backend.calls).not.toContain("open");
    expect(unlockSession).not.toHaveBeenCalled();

    // The typed unlock: the password is sealed for the next lock.
    await service.noteTypedPasswordUnlock(PASSWORD);
    expect(backend.calls).toEqual(["rearm"]);
    sessionUnlocked = false;
    expect((await service.status()).state).toBe("ready");
  });
});

describe("unlocking with a touch", () => {
  it("opens the vault through the same session unlock a typed password uses, then seals again", async () => {
    const { service, backend } = await enabledService();
    sessionUnlocked = false;
    const result = await service.unlock();
    expect(result.ok && result.data.outcome).toBe("unlocked");
    expect(unlockSession).toHaveBeenCalledTimes(1);
    expect(unlockSession).toHaveBeenCalledWith(PASSWORD);
    expect(backend.calls).toEqual(["enroll", "open", "rearm"]);
    expect(audits.at(-1)).toEqual({ kind: "touch_id", action: "used_to_unlock", actor: "user" });
    sessionUnlocked = false;
    expect((await service.status()).state).toBe("ready");
  });

  it("falls back to the password after five cancelled or failed touches", async () => {
    const { service, backend } = await enabledService();
    sessionUnlocked = false;
    backend.nextOpen = ["cancelled", "failed", "cancelled", "cancelled", "failed"];
    for (let attempt = 1; attempt < BIOMETRIC_MAX_ATTEMPTS; attempt += 1) {
      const result = await service.unlock();
      expect(result.ok && result.data.outcome).toBe("cancelled");
      expect(result.ok && result.data.status.state).toBe("ready");
    }
    const fifth = await service.unlock();
    expect(fifth.ok && fifth.data.outcome).toBe("fallback");
    expect(fifth.ok && fifth.data.status.state).toBe("paused_attempts");

    const opensBefore = backend.calls.filter((call) => call === "open").length;
    const sixth = await service.unlock();
    expect(sixth.ok && sixth.data.outcome).toBe("fallback");
    expect(backend.calls.filter((call) => call === "open").length).toBe(opensBefore);
    expect(unlockSession).not.toHaveBeenCalled();

    // The password brings it back.
    await service.noteTypedPasswordUnlock(PASSWORD);
    sessionUnlocked = false;
    expect((await service.status()).state).toBe("ready");
  });

  it("falls back to the password on any OS error", async () => {
    const { service, backend } = await enabledService();
    sessionUnlocked = false;
    backend.nextOpen = ["lockout"];
    const result = await service.unlock();
    expect(result.ok && result.data.outcome).toBe("fallback");
    expect(result.ok && result.data.status.state).toBe("paused_error");
    expect(warnings.join("\n")).toContain("code=lockout");
  });

  it("switches off with a notice when the fingerprints changed since it was turned on", async () => {
    const { service, backend } = await enabledService();
    sessionUnlocked = false;
    backend.probeResult = { ...backend.probeResult, stateHash: HASH_B };
    const result = await service.unlock();
    expect(result.ok && result.data.outcome).toBe("fallback");
    expect(result.ok && result.data.status).toMatchObject({
      enabled: false,
      state: "off",
      notice: "fingerprints_changed",
    });
    expect(backend.calls).not.toContain("open");
    expect(backend.sealed).toBeNull();
    expect(JSON.parse(settingsOnDisk())).toMatchObject({ enabled: false, notice: "fingerprints_changed", stateHash: null });
    expect(audits.at(-1)).toEqual({ kind: "touch_id", action: "disabled", actor: "service", reason: "fingerprints_changed" });
  });

  it("switches off with a notice when the OS says the sealed secret is invalidated", async () => {
    const { service, backend } = await enabledService();
    sessionUnlocked = false;
    backend.nextOpen = ["invalidated"];
    const result = await service.unlock();
    expect(result.ok && result.data.status).toMatchObject({ enabled: false, notice: "fingerprints_changed" });
    expect(backend.calls).toContain("forget");
  });

  it("catches a finger changed while Vex was closed at the first typed unlock", async () => {
    await writeBiometricSettings(settingsFile, {
      version: 1,
      enabled: true,
      kind: "touch_id",
      stateHash: HASH_A,
      notice: null,
    });
    const backend = fakeBackend();
    backend.probeResult = { ...backend.probeResult, stateHash: HASH_B };
    const service = createBiometricUnlockService(deps({ ok: true, backend }));
    await service.noteTypedPasswordUnlock(PASSWORD);
    expect(backend.calls).not.toContain("rearm");
    expect(await service.status()).toMatchObject({ enabled: false, notice: "fingerprints_changed" });
  });

  it("switches off when the sealed password no longer opens the vault", async () => {
    const { service, backend } = await enabledService();
    backend.sealed = "an older password 1";
    sessionUnlocked = false;
    const result = await service.unlock();
    expect(result.ok && result.data.outcome).toBe("fallback");
    expect(result.ok && result.data.status).toMatchObject({ enabled: false, notice: "password_changed" });
  });

  it("turning it on again clears the notice", async () => {
    const { service, backend } = await enabledService();
    backend.probeResult = { ...backend.probeResult, stateHash: HASH_B };
    expect((await service.status()).notice).toBe("fingerprints_changed");
    const again = await service.enable(PASSWORD);
    expect(again.ok && again.data.status).toMatchObject({ enabled: true, notice: null, state: "ready" });
    expect(JSON.parse(settingsOnDisk()).stateHash).toBe(HASH_B);
  });
});

describe("the API for other vault flows", () => {
  it("clearSecret (forgot password / new vault) forgets the seal and turns it off", async () => {
    const { service, backend } = await enabledService();
    await service.clearSecret();
    expect(backend.sealed).toBeNull();
    expect(backend.calls).toContain("forget");
    expect(JSON.parse(settingsOnDisk())).toMatchObject({ enabled: false, notice: null });
  });

  it("replaceSecret seals the new password, and switches off with a notice if it cannot", async () => {
    const { service, backend } = await enabledService();
    await service.replaceSecret("the new password 2");
    expect(backend.sealed).toBe("the new password 2");

    backend.replaceCode = "cancelled";
    await service.replaceSecret("the newest password 3");
    expect(await service.status()).toMatchObject({ enabled: false, notice: "password_changed" });
  });

  it("replaceSecret does nothing while the feature is off", async () => {
    const backend = fakeBackend();
    await createBiometricUnlockService(deps({ ok: true, backend })).replaceSecret("the new password 2");
    expect(backend.calls).toEqual([]);
  });
});

describe("the password never leaves the sealed path", () => {
  it("is in no status, result, audit event, warning or settings file", async () => {
    const backend = fakeBackend();
    const service = createBiometricUnlockService(deps({ ok: true, backend }));
    const seen: unknown[] = [];
    seen.push(await service.enable(PASSWORD));
    sessionUnlocked = false;
    backend.nextOpen = ["cancelled", "lockout"];
    seen.push(await service.unlock(), await service.unlock());
    await service.noteTypedPasswordUnlock(PASSWORD);
    sessionUnlocked = false;
    seen.push(await service.unlock(), await service.status());
    backend.probeResult = { ...backend.probeResult, stateHash: HASH_B };
    seen.push(await service.status(), await service.disable());
    const everything = JSON.stringify({ seen, audits, warnings, file: settingsOnDisk() });
    expect(everything).not.toContain("SENTINEL-7f3a");
    expect(everything).not.toContain(PASSWORD);
    // It did reach the one place it belongs: the session unlock.
    expect(unlockSession).toHaveBeenCalledWith(PASSWORD);
  });
});
