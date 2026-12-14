/**
 * The Touch ID / Windows Hello state machine, with the OS behind a fake
 * backend. The real Secure Enclave round trip is `pnpm probe:biometric`
 * (no prompt) and the owner's live check (a finger); these tests own the
 * policy: opt-in, the restart rule, the five-attempt fallback, fingerprints
 * changed, reset, the silent touch (the system's glyph in Vex's window, its
 * cancel, its fallback to the sheet), and that the password never leaves the
 * sealed path.
 */

import { mkdtempSync, readFileSync, rmSync, statSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { err, ok, type Result } from "@shared/ipc/result.js";
import type { BiometricBackend, BiometricOutcome, EmbeddedBiometrics, EmbeddedPlace } from "../backend.js";
import type { BiometricNativeCode, EmbeddedRect, NativeBiometricStatus } from "../native.js";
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
let infos: string[];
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
    info: (message) => infos.push(message),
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
  infos = [];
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

describe("re-authenticating with a touch (a change that widens spending limits)", () => {
  it("verifies the sealed password, seals it again, opens no session and returns no secret", async () => {
    const { service, backend } = await enabledService();
    const verifyPassword = vi.fn(async (password: string) => {
      if (password !== PASSWORD) throw new WrongPassword("invalid");
    });
    const verifying = createBiometricUnlockService(deps({ ok: true, backend }, { verifyPassword }));
    await verifying.noteTypedPasswordUnlock(PASSWORD);
    backend.calls.length = 0;
    const outcome = await verifying.reauthenticate();
    expect(outcome).toBe("verified");
    expect(verifyPassword).toHaveBeenCalledWith(PASSWORD);
    expect(backend.calls).toEqual(["open", "rearm"]);
    expect(backend.sealed).toBe(PASSWORD);
    expect(unlockSession).not.toHaveBeenCalled();
    expect(JSON.stringify(outcome)).not.toContain(PASSWORD);
    expect((await service.status()).state).toBe("ready");
  });

  it("answers cancelled or failed for a touch that did not land, and counts it", async () => {
    const { service, backend } = await enabledService();
    backend.nextOpen = ["cancelled", "failed", "cancelled", "cancelled", "failed"];
    expect(await service.reauthenticate()).toBe("cancelled");
    expect(await service.reauthenticate()).toBe("failed");
    expect(await service.reauthenticate()).toBe("cancelled");
    expect(await service.reauthenticate()).toBe("cancelled");
    expect(await service.reauthenticate()).toBe("failed");
    expect((await service.status()).state).toBe("paused_attempts");
    const opensBefore = backend.calls.filter((call) => call === "open").length;
    expect(await service.reauthenticate()).toBe("unavailable");
    expect(backend.calls.filter((call) => call === "open").length).toBe(opensBefore);
  });

  it("is unavailable while the vault is locked, before the password was typed, or with the feature off", async () => {
    const { service, backend } = await enabledService();
    sessionUnlocked = false;
    expect(await service.reauthenticate()).toBe("unavailable");
    sessionUnlocked = true;
    const fresh = createBiometricUnlockService(deps({ ok: true, backend }));
    expect(await fresh.reauthenticate()).toBe("unavailable");
    const off = createBiometricUnlockService(deps({ ok: false, reason: "not_offered", kind: null }));
    expect(await off.reauthenticate()).toBe("unavailable");
    expect(backend.calls.filter((call) => call === "open")).toEqual([]);
  });

  it("switches off when the sealed password no longer opens the vault", async () => {
    const { service, backend } = await enabledService();
    backend.sealed = "an older password 1";
    expect(await service.reauthenticate()).toBe("unavailable");
    expect(await service.status()).toMatchObject({ enabled: false, notice: "password_changed" });
  });

  it("pauses on an OS error and answers unavailable", async () => {
    const { service, backend } = await enabledService();
    backend.nextOpen = ["lockout"];
    expect(await service.reauthenticate()).toBe("unavailable");
    expect((await service.status()).state).toBe("paused_error");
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

interface SilentControl {
  readonly places: EmbeddedPlace[];
  readonly moves: EmbeddedRect[];
  cancels: number;
  /** Whether a cancel answers the waiting open, as the addon does. */
  cancelAnswers: boolean;
  /** A finger on the sensor: the waiting open gets the sealed secret, and the seal is spent. */
  touch(): void;
  /** The waiting open ends with this code. */
  refuse(code: BiometricNativeCode): void;
  waiting(): number;
  /** Evaluations the fake addon started; a start while one is pending adopts it. */
  evaluations: number;
  /** An evaluation is pending on the seal (a cancel hid it, it did not end). */
  evaluationPending: boolean;
}

function silentBackend(options: { readonly trackEvaluation?: boolean } = {}): { backend: FakeBackend; silent: SilentControl } {
  const backend = fakeBackend();
  const pending: Array<(outcome: BiometricOutcome<string>) => void> = [];
  const answer = (outcome: BiometricOutcome<string>): void => {
    const resolve = pending.shift();
    if (resolve === undefined) throw new Error("nothing is waiting");
    resolve(outcome);
  };
  const silent: SilentControl = {
    places: [],
    moves: [],
    cancels: 0,
    cancelAnswers: true,
    touch: () => {
      const secret = backend.sealed;
      if (secret === null) throw new Error("nothing sealed");
      backend.sealed = null;
      silent.evaluationPending = false;
      answer({ ok: true, value: secret });
    },
    refuse: (code) => {
      silent.evaluationPending = false;
      answer({ ok: false, code });
    },
    waiting: () => pending.length,
    evaluations: 0,
    evaluationPending: false,
  };
  const embedded: EmbeddedBiometrics = {
    open: (place) => {
      backend.calls.push("openEmbedded");
      silent.places.push(place);
      if (!silent.evaluationPending) {
        silent.evaluations += 1;
        silent.evaluationPending = true;
      }
      return new Promise((resolve) => {
        pending.push(resolve);
      });
    },
    move: (rect) => {
      silent.moves.push(rect);
    },
    cancel: () => {
      backend.calls.push("cancelEmbedded");
      silent.cancels += 1;
      if (!silent.cancelAnswers) return;
      while (pending.length > 0) answer({ ok: false, code: "cancelled" });
    },
    pending: () => options.trackEvaluation === true && silent.evaluationPending,
  };
  return { backend: Object.assign(backend, { embedded }), silent };
}

const PLACE: EmbeddedPlace = { contentView: Buffer.alloc(8), rect: { x: 640, y: 300, width: 56, height: 56 } };

/** Waits until the service has asked the backend for its `opens`-th glyph. */
async function listening(silent: SilentControl, opens: number): Promise<void> {
  await vi.waitFor(() => {
    expect(silent.places.length).toBe(opens);
  });
}

describe("the silent touch (the system's glyph in Vex's window, no sheet)", () => {
  it("opens the vault with a touch on the glyph, never the sheet, then seals again", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    sessionUnlocked = false;
    const result = service.unlockEmbedded(PLACE);
    await listening(silent, 1);
    expect(silent.places).toEqual([PLACE]);
    silent.touch();
    const answer = await result;
    expect(answer.ok && answer.data.outcome).toBe("unlocked");
    expect(unlockSession).toHaveBeenCalledWith(PASSWORD);
    expect(backend.calls).toEqual(["enroll", "openEmbedded", "rearm"]);
    expect(backend.calls).not.toContain("open");
    expect(audits.at(-1)).toEqual({ kind: "touch_id", action: "used_to_unlock", actor: "user" });
  });

  it("does not hold the status behind a glyph that is still listening", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    sessionUnlocked = false;
    const result = service.unlockEmbedded(PLACE);
    await listening(silent, 1);
    expect(silent.waiting()).toBe(1);
    expect((await service.status()).state).toBe("ready");
    silent.cancelAnswers = false;
    service.cancelEmbedded("renderer");
    silent.refuse("cancelled");
    expect((await result).ok).toBe(true);
  });

  it("a cancel answers at once, counts as no try and spends nothing", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    sessionUnlocked = false;
    for (let attempt = 0; attempt <= BIOMETRIC_MAX_ATTEMPTS; attempt += 1) {
      const result = service.unlockEmbedded(PLACE);
      await listening(silent, attempt + 1);
      service.cancelEmbedded("renderer");
      const answer = await result;
      expect(answer.ok && answer.data.outcome).toBe("cancelled");
      expect(answer.ok && answer.data.status.state).toBe("ready");
    }
    expect(silent.cancels).toBe(BIOMETRIC_MAX_ATTEMPTS + 1);
    expect(backend.sealed).toBe(PASSWORD);
    expect(unlockSession).not.toHaveBeenCalled();
  });

  it("a typed password stops the glyph first, then seals again for the next lock", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    sessionUnlocked = false;
    const result = service.unlockEmbedded(PLACE);
    await listening(silent, 1);
    // The vault's own unlock runs after this hook has cancelled the glyph.
    await service.noteTypedPasswordUnlock(PASSWORD);
    const answer = await result;
    expect(answer.ok && answer.data.outcome).toBe("cancelled");
    expect(silent.cancels).toBeGreaterThanOrEqual(1);
    expect(backend.calls.indexOf("cancelEmbedded")).toBeLessThan(backend.calls.lastIndexOf("rearm"));
    expect(unlockSession).not.toHaveBeenCalled();
    expect((await service.status()).state).toBe("ready");
  });

  it("a touch that lands as the cancel does opens no session, and is sealed again", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    sessionUnlocked = false;
    silent.cancelAnswers = false;
    const result = service.unlockEmbedded(PLACE);
    await listening(silent, 1);
    service.cancelEmbedded("renderer");
    silent.touch();
    const answer = await result;
    expect(answer.ok && answer.data.outcome).toBe("cancelled");
    expect(unlockSession).not.toHaveBeenCalled();
    expect(backend.sealed).toBe(PASSWORD);
    expect(audits.some((event) => event.action === "used_to_unlock")).toBe(false);
  });

  it("a newer request replaces the one still listening", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    sessionUnlocked = false;
    const first = service.unlockEmbedded(PLACE);
    await listening(silent, 1);
    const second = service.unlockEmbedded(PLACE);
    await listening(silent, 2);
    const firstAnswer = await first;
    expect(firstAnswer.ok && firstAnswer.data.outcome).toBe("cancelled");
    silent.touch();
    const secondAnswer = await second;
    expect(secondAnswer.ok && secondAnswer.data.outcome).toBe("unlocked");
    expect(unlockSession).toHaveBeenCalledTimes(1);
  });

  it("five failed touches on the glyph pause it, as on the sheet", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    sessionUnlocked = false;
    let last: Awaited<ReturnType<typeof service.unlockEmbedded>> | null = null;
    for (let attempt = 0; attempt < BIOMETRIC_MAX_ATTEMPTS; attempt += 1) {
      const result = service.unlockEmbedded(PLACE);
      await listening(silent, attempt + 1);
      silent.refuse("failed");
      last = await result;
    }
    expect(last?.ok && last.data.outcome).toBe("fallback");
    expect(last?.ok && last.data.status.state).toBe("paused_attempts");
  });

  it("the glyph follows its cell only while it listens", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    sessionUnlocked = false;
    const moved: EmbeddedRect = { x: 600, y: 320, width: 56, height: 56 };
    service.moveEmbedded(moved);
    expect(silent.moves).toEqual([]);
    const result = service.unlockEmbedded(PLACE);
    await listening(silent, 1);
    service.moveEmbedded(moved);
    expect(silent.moves).toEqual([moved]);
    service.cancelEmbedded("renderer");
    await result;
    service.moveEmbedded(moved);
    expect(silent.moves).toEqual([moved]);
  });

  it("answers sheet when no glyph can be shown: no embedded view, no window, or the system refused it", async () => {
    const plain = await enabledService();
    sessionUnlocked = false;
    const noView = await plain.service.unlockEmbedded(PLACE);
    expect(noView.ok && noView.data.outcome).toBe("sheet");
    expect(plain.backend.calls).toEqual(["enroll"]);

    sessionUnlocked = true;
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    sessionUnlocked = false;
    const noWindow = await service.unlockEmbedded(null);
    expect(noWindow.ok && noWindow.data.outcome).toBe("sheet");
    expect(silent.places).toEqual([]);

    const refused = service.unlockEmbedded(PLACE);
    await listening(silent, 1);
    silent.refuse("embedded_unavailable");
    const answer = await refused;
    expect(answer.ok && answer.data.outcome).toBe("sheet");
    expect(answer.ok && answer.data.status.state).toBe("ready");
    expect(warnings).toEqual([]);
    // The sheet still works from here.
    const sheet = await service.unlock();
    expect(sheet.ok && sheet.data.outcome).toBe("unlocked");
  });

  it("is not offered before the password was typed once since launch", async () => {
    const { backend, silent } = silentBackend();
    const service = createBiometricUnlockService(deps({ ok: true, backend }));
    await writeBiometricSettings(settingsFile, { version: 1, enabled: true, kind: "touch_id", stateHash: HASH_A, notice: null });
    backend.sealed = PASSWORD;
    sessionUnlocked = false;
    const result = await service.unlockEmbedded(PLACE);
    expect(result.ok && result.data.outcome).toBe("fallback");
    expect(result.ok && result.data.status.state).toBe("needs_password");
    expect(silent.places).toEqual([]);
  });

  it("turning it off stops a glyph that is listening, without counting a try", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    sessionUnlocked = false;
    const result = service.unlockEmbedded(PLACE);
    await listening(silent, 1);
    await service.disable();
    const answer = await result;
    expect(answer.ok && answer.data.outcome).toBe("cancelled");
    expect(answer.ok && answer.data.status.state).toBe("off");
    expect(silent.cancels).toBeGreaterThanOrEqual(1);
  });
});

describe("the silent confirmation (Confirm it's you, the glyph over the dialog's cell)", () => {
  it("verifies the sealed password, seals it again, opens no session and never shows the sheet", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    backend.calls.length = 0;
    const outcome = service.reauthenticateEmbedded(PLACE);
    await listening(silent, 1);
    expect(silent.places).toEqual([PLACE]);
    silent.touch();
    expect(await outcome).toBe("verified");
    expect(backend.calls).toEqual(["openEmbedded", "rearm"]);
    expect(backend.sealed).toBe(PASSWORD);
    expect(unlockSession).not.toHaveBeenCalled();
    expect(audits.some((event) => event.action === "used_to_unlock")).toBe(false);
    expect(infos.at(-1)).toContain("[biometric] embedded for=reauth evaluation=started end=ok by=none");
    expect((await service.status()).state).toBe("ready");
  });

  it("does not hold the status, or a typed password's check, behind a glyph that listens", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    const outcome = service.reauthenticateEmbedded(PLACE);
    await listening(silent, 1);
    expect((await service.status()).state).toBe("ready");
    service.cancelEmbedded("password_reauth", "reauth");
    expect(await outcome).toBe("cancelled");
  });

  it("our own cancel is no try: it spends nothing, and the next start adopts the same evaluation", async () => {
    const { backend, silent } = silentBackend({ trackEvaluation: true });
    const { service } = await enabledService(backend);
    for (let attempt = 0; attempt <= BIOMETRIC_MAX_ATTEMPTS; attempt += 1) {
      const outcome = service.reauthenticateEmbedded(PLACE);
      await listening(silent, attempt + 1);
      service.cancelEmbedded("renderer", "reauth");
      expect(await outcome).toBe("cancelled");
    }
    expect((await service.status()).state).toBe("ready");
    expect(backend.sealed).toBe(PASSWORD);
    // ONE EVALUATION PER SEAL: every start after the first adopted it.
    expect(silent.evaluations).toBe(1);
    expect(infos.filter((line) => line.includes("for=reauth evaluation=adopted"))).toHaveLength(BIOMETRIC_MAX_ATTEMPTS);
    expect(infos.every((line) => !line.includes("by=os"))).toBe(true);
    const relisten = service.reauthenticateEmbedded(PLACE);
    await listening(silent, BIOMETRIC_MAX_ATTEMPTS + 2);
    silent.touch();
    expect(await relisten).toBe("verified");
    expect(silent.evaluations).toBe(1);
  });

  it("the system's own cancel and a failed finger count, and five of them pause it", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    const codes = ["cancelled", "failed", "cancelled", "failed", "failed"] as const;
    for (const [index, code] of codes.entries()) {
      const outcome = service.reauthenticateEmbedded(PLACE);
      await listening(silent, index + 1);
      silent.refuse(code);
      expect(await outcome).toBe(code);
    }
    expect((await service.status()).state).toBe("paused_attempts");
    expect(await service.reauthenticateEmbedded(PLACE)).toBe("unavailable");
    expect(silent.places).toHaveLength(codes.length);
    // The password brings it back, as after the sheet.
    await service.noteTypedPasswordUnlock(PASSWORD);
    expect((await service.status()).state).toBe("ready");
  });

  it("a touch that lands as our cancel does confirms nothing, and is sealed again", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    silent.cancelAnswers = false;
    const verifyPassword = vi.fn(async (password: string) => {
      if (password !== PASSWORD) throw new WrongPassword("invalid");
    });
    const verifying = createBiometricUnlockService(deps({ ok: true, backend }, { verifyPassword }));
    await verifying.noteTypedPasswordUnlock(PASSWORD);
    const outcome = verifying.reauthenticateEmbedded(PLACE);
    await listening(silent, 1);
    verifying.cancelEmbedded("password_reauth", "reauth");
    silent.touch();
    expect(await outcome).toBe("cancelled");
    expect(verifyPassword).not.toHaveBeenCalled();
    expect(backend.sealed).toBe(PASSWORD);
    expect((await service.status()).state).toBe("ready");
  });

  it("switches off when the fingerprints changed (the seal is invalidated)", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    const outcome = service.reauthenticateEmbedded(PLACE);
    await listening(silent, 1);
    silent.refuse("invalidated");
    expect(await outcome).toBe("unavailable");
    expect(await service.status()).toMatchObject({ enabled: false, notice: "fingerprints_changed" });
    expect(backend.calls).toContain("forget");
  });

  it("switches off when the sealed password no longer opens the vault", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    backend.sealed = "an older password 1";
    const outcome = service.reauthenticateEmbedded(PLACE);
    await listening(silent, 1);
    silent.touch();
    expect(await outcome).toBe("unavailable");
    expect(await service.status()).toMatchObject({ enabled: false, notice: "password_changed" });
    expect(JSON.stringify({ warnings, infos })).not.toContain("an older password 1");
  });

  it("pauses on an OS error and answers unavailable", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    const outcome = service.reauthenticateEmbedded(PLACE);
    await listening(silent, 1);
    silent.refuse("lockout");
    expect(await outcome).toBe("unavailable");
    expect((await service.status()).state).toBe("paused_error");
  });

  it("the sheet stands in where no glyph can be shown: no embedded view, no window, or the system refused it", async () => {
    const plain = await enabledService();
    plain.backend.calls.length = 0;
    expect(await plain.service.reauthenticateEmbedded(PLACE)).toBe("verified");
    expect(plain.backend.calls).toEqual(["open", "rearm"]);

    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    backend.calls.length = 0;
    expect(await service.reauthenticateEmbedded(null)).toBe("verified");
    expect(silent.places).toEqual([]);
    expect(backend.calls).toEqual(["open", "rearm"]);

    backend.calls.length = 0;
    const refused = service.reauthenticateEmbedded(PLACE);
    await listening(silent, 1);
    silent.refuse("embedded_unavailable");
    expect(await refused).toBe("verified");
    expect(backend.calls).toEqual(["openEmbedded", "open", "rearm"]);
    expect(warnings).toEqual([]);
  });

  it("never shows the sheet over a glyph's evaluation that is still pending", async () => {
    const { backend, silent } = silentBackend({ trackEvaluation: true });
    const { service } = await enabledService(backend);
    const outcome = service.reauthenticateEmbedded(PLACE);
    await listening(silent, 1);
    service.cancelEmbedded("renderer", "reauth");
    await outcome;
    expect(silent.evaluationPending).toBe(true);
    backend.calls.length = 0;
    expect(await service.reauthenticate()).toBe("unavailable");
    expect(backend.calls).not.toContain("open");
    // Not a failed touch, and not a pause.
    expect((await service.status()).state).toBe("ready");
  });

  it("is refused while the vault is locked, before the password was typed, or with the feature off", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    sessionUnlocked = false;
    expect(await service.reauthenticateEmbedded(PLACE)).toBe("unavailable");
    sessionUnlocked = true;
    const fresh = createBiometricUnlockService(deps({ ok: true, backend }));
    expect(await fresh.reauthenticateEmbedded(PLACE)).toBe("unavailable");
    await service.disable();
    expect(await service.reauthenticateEmbedded(PLACE)).toBe("unavailable");
    expect(silent.places).toEqual([]);
    expect(backend.calls.filter((call) => call === "open")).toEqual([]);
  });

  it("a lock answers a confirmation still listening, and the lock screen's touch then unlocks", async () => {
    const { backend, silent } = silentBackend({ trackEvaluation: true });
    const { service } = await enabledService(backend);
    const confirming = service.reauthenticateEmbedded(PLACE);
    await listening(silent, 1);
    sessionUnlocked = false;
    const unlocking = service.unlockEmbedded(PLACE);
    await listening(silent, 2);
    expect(await confirming).toBe("cancelled");
    expect(infos.some((line) => line.includes("for=reauth") && line.includes("by=session_locked"))).toBe(true);
    silent.touch();
    const unlocked = await unlocking;
    expect(unlocked.ok && unlocked.data.outcome).toBe("unlocked");
    // The lock screen's touch went to the unlock, never to the confirmation.
    expect(unlockSession).toHaveBeenCalledTimes(1);
    expect(silent.evaluations).toBe(1);
  });

  it("a touch that lands after the vault locked confirms nothing, and is sealed again for the lock screen", async () => {
    const { backend, silent } = silentBackend();
    const verifyPassword = vi.fn(async () => undefined);
    const { service: first } = await enabledService(backend);
    const service = createBiometricUnlockService(deps({ ok: true, backend }, { verifyPassword }));
    await service.noteTypedPasswordUnlock(PASSWORD);
    const outcome = service.reauthenticateEmbedded(PLACE);
    await listening(silent, 1);
    sessionUnlocked = false;
    silent.touch();
    expect(await outcome).toBe("unavailable");
    expect(verifyPassword).not.toHaveBeenCalled();
    expect(backend.sealed).toBe(PASSWORD);
    expect((await first.status()).state).toBe("ready");
  });

  it("never takes the lock screen's touch, and a cancel or a move for one leaves the other alone", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    sessionUnlocked = false;
    const unlocking = service.unlockEmbedded(PLACE);
    await listening(silent, 1);
    // Unlocked again in the meantime (the guard, not a real path): a
    // confirmation must wait its turn rather than take the lock screen's.
    sessionUnlocked = true;
    expect(await service.reauthenticateEmbedded(PLACE)).toBe("unavailable");
    expect(silent.places).toHaveLength(1);
    const moved: EmbeddedRect = { x: 10, y: 20, width: 56, height: 40 };
    service.moveEmbedded(moved, "reauth");
    service.cancelEmbedded("renderer", "reauth");
    expect(silent.moves).toEqual([]);
    expect(silent.cancels).toBe(0);
    service.moveEmbedded(moved, "unlock");
    expect(silent.moves).toEqual([moved]);
    service.cancelEmbedded("renderer", "unlock");
    const answer = await unlocking;
    expect(answer.ok && answer.data.outcome).toBe("cancelled");
  });

  it("the confirmation's glyph follows its cell only while it listens", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    const moved: EmbeddedRect = { x: 600, y: 320, width: 56, height: 40 };
    service.moveEmbedded(moved, "reauth");
    expect(silent.moves).toEqual([]);
    const outcome = service.reauthenticateEmbedded(PLACE);
    await listening(silent, 1);
    service.moveEmbedded(moved, "reauth");
    expect(silent.moves).toEqual([moved]);
    service.cancelEmbedded("renderer", "reauth");
    await outcome;
    service.moveEmbedded(moved, "reauth");
    expect(silent.moves).toEqual([moved]);
  });

  it("a newer confirmation replaces the one still listening; only the newer one can count", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    const first = service.reauthenticateEmbedded(PLACE);
    await listening(silent, 1);
    const second = service.reauthenticateEmbedded(PLACE);
    await listening(silent, 2);
    expect(await first).toBe("cancelled");
    silent.touch();
    expect(await second).toBe("verified");
  });

  it("never puts the sealed password in an outcome, a log line or a warning", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    const seen: unknown[] = [];
    const verified = service.reauthenticateEmbedded(PLACE);
    await listening(silent, 1);
    silent.touch();
    seen.push(await verified);
    const failed = service.reauthenticateEmbedded(PLACE);
    await listening(silent, 2);
    silent.refuse("failed");
    seen.push(await failed);
    const everything = JSON.stringify({ seen, infos, warnings, audits, file: settingsOnDisk() });
    expect(everything).not.toContain("SENTINEL-7f3a");
  });

  it("a stop sent after the request arrived, before its glyph listened, refuses it: no glyph and no try", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    // The request arrives (main reads the mark), then the dialog's Confirm or
    // Cancel stops a glyph that is not listening yet.
    const mark = service.reauthCancelMark();
    service.cancelEmbedded("renderer", "reauth");
    expect(await service.reauthenticateEmbedded(PLACE, mark)).toBe("cancelled");
    expect(silent.places).toEqual([]);
    expect((await service.status()).state).toBe("ready");
    // A stop for the lock screen's touch does not move it; a fresh request listens.
    const fresh = service.reauthCancelMark();
    service.cancelEmbedded("renderer", "unlock");
    const outcome = service.reauthenticateEmbedded(PLACE, fresh);
    await listening(silent, 1);
    silent.touch();
    expect(await outcome).toBe("verified");
  });

  it("a touch that completes after the renderer's stop confirms nothing", async () => {
    const { backend, silent } = silentBackend();
    const { service } = await enabledService(backend);
    // The addon's answer to the stop comes after the finger's: the finger wins
    // the race natively, and main still refuses it.
    silent.cancelAnswers = false;
    const outcome = service.reauthenticateEmbedded(PLACE, service.reauthCancelMark());
    await listening(silent, 1);
    service.cancelEmbedded("renderer", "reauth");
    silent.touch();
    expect(await outcome).toBe("cancelled");
    expect(backend.sealed).toBe(PASSWORD);
  });
});
