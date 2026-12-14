/**
 * Re-authentication for a widening spending-limits change: the vault password
 * under the unlock throttle, or a touch whose password never leaves the
 * biometric service. Every outcome but a verified one is a refusal.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BiometricEmbeddedRect } from "@shared/schemas/biometric-unlock.js";
import type { BiometricReauthOutcome } from "../../secrets/biometric/service.js";
import { reauthFailureMessage, verifySpendReauth, type SpendReauthDeps } from "../reauth.js";

const PASSWORD = "correct horse battery staple SENTINEL-91";

class WrongPassword extends Error {}
class VaultMissing extends Error {}

let throttle: { allowed: boolean; retryAfterMs: number; failures: number; successes: number; armOnFailure: boolean };
let biometric: () => Promise<BiometricReauthOutcome>;
let touchRects: Array<BiometricEmbeddedRect | null>;
let events: string[];
let warnings: string[];
let verifyPassword: ReturnType<typeof vi.fn<(password: string) => Promise<void>>>;

function deps(): SpendReauthDeps {
  return {
    throttle: {
      check: () => (throttle.allowed ? { allowed: true } : { allowed: false, retryAfterMs: throttle.retryAfterMs }),
      failure: () => {
        throttle.failures += 1;
        if (throttle.armOnFailure) throttle.allowed = false;
      },
      success: () => {
        throttle.successes += 1;
      },
    },
    verifyPassword: async (password) => {
      events.push("verify");
      await verifyPassword(password);
    },
    isWrongPassword: (cause) => cause instanceof WrongPassword,
    isVaultMissing: (cause) => cause instanceof VaultMissing,
    reauthenticateWithBiometrics: (rect) => {
      touchRects.push(rect);
      return biometric();
    },
    cancelTouch: () => {
      events.push("cancelTouch");
    },
    warn: (message) => warnings.push(message),
  };
}

beforeEach(() => {
  throttle = { allowed: true, retryAfterMs: 4_000, failures: 0, successes: 0, armOnFailure: false };
  biometric = async () => "verified";
  touchRects = [];
  events = [];
  warnings = [];
  verifyPassword = vi.fn(async (password: string) => {
    if (password !== PASSWORD) throw new WrongPassword("invalid");
  });
});

describe("password", () => {
  it("a right password verifies and resets the throttle", async () => {
    expect(await verifySpendReauth({ kind: "password", password: PASSWORD }, deps())).toEqual({ ok: true, method: "password" });
    expect(verifyPassword).toHaveBeenCalledWith(PASSWORD);
    expect(throttle).toMatchObject({ failures: 0, successes: 1 });
  });

  it("stops a silent touch still listening before the password is checked", async () => {
    await verifySpendReauth({ kind: "password", password: "nope" }, deps());
    expect(events).toEqual(["cancelTouch", "verify"]);
    expect(touchRects).toEqual([]);
  });

  it("a wrong password is refused and advances the throttle, with its window", async () => {
    throttle.armOnFailure = true;
    const outcome = await verifySpendReauth({ kind: "password", password: "nope" }, deps());
    expect(outcome).toEqual({ ok: false, reason: "wrong_password", retryAfterMs: 4_000 });
    expect(throttle).toMatchObject({ failures: 1, successes: 0 });
  });

  it("a throttle already holding refuses without checking the password", async () => {
    throttle.allowed = false;
    const outcome = await verifySpendReauth({ kind: "password", password: PASSWORD }, deps());
    expect(outcome).toEqual({ ok: false, reason: "throttled", retryAfterMs: 4_000 });
    expect(verifyPassword).not.toHaveBeenCalled();
    expect(throttle.successes).toBe(0);
  });

  it("an unreadable or missing vault is refused without advancing the throttle", async () => {
    verifyPassword.mockRejectedValueOnce(new Error("EIO"));
    expect(await verifySpendReauth({ kind: "password", password: PASSWORD }, deps())).toEqual({
      ok: false,
      reason: "vault_unavailable",
    });
    verifyPassword.mockRejectedValueOnce(new VaultMissing("missing"));
    expect(await verifySpendReauth({ kind: "password", password: PASSWORD }, deps())).toEqual({
      ok: false,
      reason: "vault_not_configured",
    });
    expect(throttle.failures).toBe(0);
    expect(warnings.join("\n")).not.toContain(PASSWORD);
  });
});

describe("touch", () => {
  it("a verified touch passes, without the password throttle", async () => {
    expect(await verifySpendReauth({ kind: "biometric" }, deps())).toEqual({ ok: true, method: "biometric" });
    expect(verifyPassword).not.toHaveBeenCalled();
    expect(throttle).toMatchObject({ failures: 0, successes: 0 });
  });

  it.each([
    ["cancelled", "biometric_cancelled"],
    ["failed", "biometric_failed"],
    ["unavailable", "biometric_unavailable"],
  ] as const)("a %s touch is refused as %s", async (outcome, reason) => {
    biometric = async () => outcome;
    expect(await verifySpendReauth({ kind: "biometric" }, deps())).toEqual({ ok: false, reason });
  });

  it("a touch with the dialog's cell is silent over it; without one it is the sheet", async () => {
    const rect = { x: 900, y: 512, width: 56, height: 40 };
    await verifySpendReauth({ kind: "biometric", place: { rect } }, deps());
    await verifySpendReauth({ kind: "biometric", place: null }, deps());
    await verifySpendReauth({ kind: "biometric" }, deps());
    expect(touchRects).toEqual([rect, null, null]);
    expect(events).toEqual([]);
  });

  it("a touch that throws is refused as unavailable", async () => {
    biometric = async () => {
      throw new Error("addon gone");
    };
    expect(await verifySpendReauth({ kind: "biometric" }, deps())).toEqual({ ok: false, reason: "biometric_unavailable" });
  });
});

describe("messages", () => {
  it("name the platform's touch and never an internal code", () => {
    expect(reauthFailureMessage("biometric_cancelled", "Windows Hello")).toContain("Windows Hello");
    expect(reauthFailureMessage("wrong_password", "Touch ID")).not.toContain("wrong_password");
  });
});
