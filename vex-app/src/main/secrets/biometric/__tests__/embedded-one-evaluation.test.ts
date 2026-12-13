/**
 * ONE EVALUATION PER SEAL (`native/biometric/src/addon_mac.mm`), through the
 * real backend and service over a fake addon that keeps the native contract:
 *
 *   - `unsealEmbedded` on a seal with an evaluation pending ADOPTS it (shows
 *     the view again, hands the new promise the same evaluation); it starts
 *     one only when none is pending;
 *   - `cancelEmbedded` answers the waiting promise `cancelled` and HIDES the
 *     view; the evaluation stays pending, nothing is invalidated;
 *   - `discard` is the one call that invalidates: the pending evaluation ends
 *     (LAErrorAppCancel) and the view goes;
 *   - a finger that matches while nobody waits spends the seal and decrypts
 *     nothing.
 *
 * A second evaluation on the same LAContext ends one of the two with
 * LAErrorSystemCancel (-4), which read on the lock screen as "Touch ID did
 * not unlock Vex" with no finger on the sensor. The fake counts the
 * evaluations each seal ever had pending at once and fails on a second.
 */

import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { ok, type Result } from "@shared/ipc/result.js";
import { macBackend, type EmbeddedPlace } from "../backend.js";
import type { MacBiometricAddon, NativeBiometricStatus, SealedHandle } from "../native.js";
import { createBiometricUnlockService, type BiometricServiceDeps } from "../service.js";

const PASSWORD = "correct horse battery staple SENTINEL-51c0";
const PLACE: EmbeddedPlace = { contentView: Buffer.alloc(8), rect: { x: 640, y: 300, width: 56, height: 56 } };
const LA_DOMAIN = "com.apple.LocalAuthentication";

function coded(code: string, laCode?: number): Error {
  return Object.assign(
    new Error("refused"),
    { code },
    laCode === undefined ? {} : { laDomain: LA_DOMAIN, laCode },
  );
}

interface Waiter {
  readonly resolve: (secret: string) => void;
  readonly reject: (cause: Error) => void;
}

interface Evaluation {
  readonly seal: Seal;
  waiter: Waiter | null;
}

interface Seal {
  readonly secret: string;
  alive: boolean;
  view: "none" | "shown" | "hidden";
  evaluation: Evaluation | null;
  /** Evaluations this seal ever started. */
  started: number;
}

interface NativeModel {
  readonly addon: MacBiometricAddon;
  /** The seals, in the order they were made. */
  readonly seals: Seal[];
  invalidations: number;
  /** The system ends the pending evaluation with this LAError. */
  end(laCode: number): void;
  /** A finger on the sensor: the pending evaluation matches. */
  touch(): void;
}

function nativeModel(): NativeModel {
  const handles = new WeakMap<SealedHandle, Seal>();
  let waiting: Evaluation | null = null;

  const sealOf = (handle: SealedHandle): Seal => {
    const seal = handles.get(handle);
    if (seal === undefined) throw new Error("not a seal");
    return seal;
  };

  const answerCancelled = (evaluation: Evaluation | null): void => {
    if (evaluation?.waiter == null) return;
    const { reject } = evaluation.waiter;
    evaluation.waiter = null;
    if (waiting === evaluation) waiting = null;
    evaluation.seal.view = "hidden";
    reject(coded("cancelled"));
  };

  // The reply, as `CallEvaluation` handles it.
  const finish = (evaluation: Evaluation, matched: boolean, laCode: number): void => {
    const { seal } = evaluation;
    if (seal.evaluation === evaluation) seal.evaluation = null;
    const waiter = evaluation.waiter;
    evaluation.waiter = null;
    if (waiting === evaluation) waiting = null;
    if (waiter !== null) {
      if (matched) {
        seal.alive = false;
        seal.view = "none";
        waiter.resolve(seal.secret);
      } else {
        if (seal.alive) seal.view = "hidden";
        waiter.reject(coded(laCode === -1 ? "failed" : "cancelled", laCode));
      }
    } else if (matched && seal.alive) {
      // Nobody to hand it to: the seal is spent, nothing decrypted.
      seal.alive = false;
      seal.view = "none";
    }
  };

  const pendingEvaluation = (): Evaluation => {
    const evaluation = model.seals.find((seal) => seal.evaluation !== null)?.evaluation ?? null;
    if (evaluation === null) throw new Error("no evaluation is pending");
    return evaluation;
  };

  const model: NativeModel = {
    seals: [],
    invalidations: 0,
    end: (laCode) => finish(pendingEvaluation(), false, laCode),
    touch: () => finish(pendingEvaluation(), true, 0),
    addon: {
      platform: "darwin",
      status: (): NativeBiometricStatus => ({ available: true, reason: null, kind: "touch_id", stateHash: null }),
      seal: (secret) => {
        const handle: SealedHandle = Object.freeze(Object.create(null));
        const seal: Seal = { secret, alive: true, view: "none", evaluation: null, started: 0 };
        handles.set(handle, seal);
        model.seals.push(seal);
        return handle;
      },
      // The sheet: only the enrolment uses it here, on a seal of its own.
      unseal: async (handle) => {
        const seal = sealOf(handle);
        if (!seal.alive) throw coded("invalid_argument");
        if (seal.evaluation !== null) throw coded("busy");
        seal.alive = false;
        return seal.secret;
      },
      discard: (handle) => {
        const seal = sealOf(handle);
        if (waiting?.seal === seal) answerCancelled(waiting);
        if (!seal.alive) return;
        seal.alive = false;
        seal.view = "none";
        model.invalidations += 1;
        if (seal.evaluation !== null) finish(seal.evaluation, false, -9);
      },
      unsealEmbedded: (handle) => {
        const seal = sealOf(handle);
        if (!seal.alive) return Promise.reject(coded("invalid_argument"));
        answerCancelled(waiting);
        seal.view = "shown";
        return new Promise<string>((resolve, reject) => {
          const waiter: Waiter = { resolve, reject };
          if (seal.evaluation !== null) {
            seal.evaluation.waiter = waiter;
            waiting = seal.evaluation;
            return;
          }
          seal.started += 1;
          const evaluation: Evaluation = { seal, waiter };
          seal.evaluation = evaluation;
          waiting = evaluation;
        });
      },
      moveEmbedded: () => undefined,
      cancelEmbedded: () => answerCancelled(waiting),
      embeddedPending: (handle) => sealOf(handle).evaluation !== null,
    },
  };
  return model;
}

let dir: string;
let sessionUnlocked: boolean;
let infos: string[];
let unlockSession: Mock<(password: string) => Promise<Result<{ readonly unlocked: true }>>>;

function deps(model: NativeModel): BiometricServiceDeps {
  return {
    loadBackend: () => ({ ok: true, backend: macBackend(model.addon) }),
    canPrompt: () => true,
    settingsFile: path.join(dir, "biometric-unlock.json"),
    isSessionUnlocked: () => sessionUnlocked,
    verifyPassword: async () => undefined,
    isWrongPassword: () => false,
    unlockSession,
    throttle: { check: () => ({ allowed: true }), failure: () => undefined, success: () => undefined },
    audit: () => undefined,
    info: (message) => infos.push(message),
    warn: () => undefined,
  };
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "vex-biometric-one-"));
  sessionUnlocked = true;
  infos = [];
  unlockSession = vi.fn(async () => {
    sessionUnlocked = true;
    return ok({ unlocked: true as const });
  });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** On, unlocked once by password, then locked: the lock screen's seal is the last one. */
async function lockedWithTouch(): Promise<{ model: NativeModel; service: ReturnType<typeof createBiometricUnlockService> }> {
  const model = nativeModel();
  // One backend for the whole service, as `index.ts` caches it.
  const backend = macBackend(model.addon);
  const service = createBiometricUnlockService({ ...deps(model), loadBackend: () => ({ ok: true, backend }) });
  const enabled = await service.enable(PASSWORD);
  expect(enabled.ok && enabled.data.outcome).toBe("enabled");
  sessionUnlocked = false;
  return { model, service };
}

function lockSeal(model: NativeModel): Seal {
  const seal = model.seals.at(-1);
  if (seal === undefined) throw new Error("nothing sealed");
  return seal;
}

describe("the silent touch keeps one evaluation per seal", () => {
  it("adopts the pending evaluation after a cancel instead of starting another", async () => {
    const { model, service } = await lockedWithTouch();
    const seal = lockSeal(model);
    const first = service.unlockEmbedded(PLACE);
    await vi.waitFor(() => {
      expect(seal.started).toBe(1);
    });
    service.cancelEmbedded("renderer");
    const cancelled = await first;
    expect(cancelled.ok && cancelled.data.outcome).toBe("cancelled");

    // The key in the cell, a re-listen, a remount: all adopt.
    for (let again = 0; again < 3; again += 1) {
      const next = service.unlockEmbedded(PLACE);
      await vi.waitFor(() => {
        expect(seal.view).toBe("shown");
      });
      service.cancelEmbedded("renderer");
      await next;
    }
    expect(seal.started).toBe(1);

    const last = service.unlockEmbedded(PLACE);
    await vi.waitFor(() => {
      expect(seal.view).toBe("shown");
    });
    model.touch();
    const answer = await last;
    expect(answer.ok && answer.data.outcome).toBe("unlocked");
    expect(unlockSession).toHaveBeenCalledTimes(1);
    expect(seal.started).toBe(1);
    expect(infos[0]).toBe("[biometric] embedded evaluation=started end=cancelled by=renderer laDomain=none laCode=none");
    expect(infos.at(-1)).toBe("[biometric] embedded evaluation=adopted end=ok by=none laDomain=none laCode=none");
  });

  it("a cancel hides the glyph and leaves the evaluation pending, never orphaned or invalidated", async () => {
    const { model, service } = await lockedWithTouch();
    const seal = lockSeal(model);
    const invalidationsBefore = model.invalidations;
    const result = service.unlockEmbedded(PLACE);
    await vi.waitFor(() => {
      expect(seal.view).toBe("shown");
    });
    service.cancelEmbedded("renderer");
    await result;
    expect(seal.view).toBe("hidden");
    expect(seal.evaluation).not.toBeNull();
    expect(seal.alive).toBe(true);
    expect(model.invalidations).toBe(invalidationsBefore);
  });

  it("a typed password's re-seal is what invalidates: the pending evaluation ends there", async () => {
    const { model, service } = await lockedWithTouch();
    const seal = lockSeal(model);
    const invalidationsBefore = model.invalidations;
    const result = service.unlockEmbedded(PLACE);
    await vi.waitFor(() => {
      expect(seal.started).toBe(1);
    });
    await service.noteTypedPasswordUnlock(PASSWORD);
    const answer = await result;
    expect(answer.ok && answer.data.outcome).toBe("cancelled");
    expect(model.invalidations).toBe(invalidationsBefore + 1);
    expect(seal.alive).toBe(false);
    expect(seal.evaluation).toBeNull();
    expect(seal.view).toBe("none");
    // The next lock's seal starts its own, once.
    sessionUnlocked = false;
    const fresh = lockSeal(model);
    expect(fresh).not.toBe(seal);
    const next = service.unlockEmbedded(PLACE);
    await vi.waitFor(() => {
      expect(fresh.started).toBe(1);
    });
    model.touch();
    expect((await next).ok).toBe(true);
    expect(infos).toContain("[biometric] embedded evaluation=started end=cancelled by=password_unlock laDomain=none laCode=none");
  });

  it("turning it off invalidates the pending evaluation too", async () => {
    const { model, service } = await lockedWithTouch();
    const seal = lockSeal(model);
    const result = service.unlockEmbedded(PLACE);
    await vi.waitFor(() => {
      expect(seal.started).toBe(1);
    });
    service.cancelEmbedded("renderer");
    await result;
    expect(seal.evaluation).not.toBeNull();
    await service.disable();
    expect(seal.alive).toBe(false);
    expect(seal.evaluation).toBeNull();
  });

  it("an evaluation the system ends is logged with its LAError, and the next start begins one", async () => {
    const { model, service } = await lockedWithTouch();
    const seal = lockSeal(model);
    const first = service.unlockEmbedded(PLACE);
    await vi.waitFor(() => {
      expect(seal.started).toBe(1);
    });
    model.end(-4);
    const answer = await first;
    expect(answer.ok && answer.data.outcome).toBe("cancelled");
    expect(infos.at(-1)).toBe(
      "[biometric] embedded evaluation=started end=cancelled by=os laDomain=com.apple.LocalAuthentication laCode=-4",
    );
    expect(seal.evaluation).toBeNull();

    const second = service.unlockEmbedded(PLACE);
    await vi.waitFor(() => {
      expect(seal.started).toBe(2);
    });
    model.end(-1);
    await second;
    expect(infos.at(-1)).toBe(
      "[biometric] embedded evaluation=started end=failed by=os laDomain=com.apple.LocalAuthentication laCode=-1",
    );
  });

  it("a finger that matches while the glyph is hidden spends the seal and opens no session", async () => {
    const { model, service } = await lockedWithTouch();
    const seal = lockSeal(model);
    const result = service.unlockEmbedded(PLACE);
    await vi.waitFor(() => {
      expect(seal.started).toBe(1);
    });
    service.cancelEmbedded("renderer");
    await result;
    model.touch();
    expect(seal.alive).toBe(false);
    expect(unlockSession).not.toHaveBeenCalled();
    // The spent seal opens nothing: the next start is refused, not a new evaluation.
    const after = await service.unlockEmbedded(PLACE);
    expect(after.ok && after.data.outcome).not.toBe("unlocked");
    expect(seal.started).toBe(1);
    expect(unlockSession).not.toHaveBeenCalled();
  });
});
