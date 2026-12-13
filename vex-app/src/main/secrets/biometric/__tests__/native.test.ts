/**
 * The addon loader: where it looks, what it accepts, and that its names match
 * the build and packaging scripts. Plus, on a Mac where `pnpm build:biometric`
 * has run, a load of the REAL addon under Node (the probe does the Electron
 * load): status() answers without prompting, and a non-interactive seal is
 * refused by the Secure Enclave.
 */

import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../logger/index.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const {
  asBiometricAddon,
  BIOMETRIC_ADDON_FILE,
  biometricAddonPath,
  loadBiometricAddon,
  nativeCodeOf,
  PACKAGED_BIOMETRIC_SUBPATH,
  resetBiometricAddonForTests,
} = await import("../native.js");

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");

describe("addon location", () => {
  it("reads the same names the build and packaging scripts write", async () => {
    const artifact: unknown = await import(pathToFileURL(path.join(APP_ROOT, "scripts", "biometric-addon-artifact.mjs")).href);
    expect(typeof artifact === "object" && artifact !== null).toBe(true);
    if (typeof artifact !== "object" || artifact === null) return;
    expect(Reflect.get(artifact, "BIOMETRIC_ADDON_FILE")).toBe(BIOMETRIC_ADDON_FILE);
    expect(Reflect.get(artifact, "PACKAGED_BIOMETRIC_SUBPATH")).toBe(PACKAGED_BIOMETRIC_SUBPATH);
  });

  it("looks beside the resources when packaged and in the staged tree in dev", () => {
    const common = { platform: "darwin" as const, arch: "arm64", resourcesPath: "/R", appPath: "/A" };
    expect(biometricAddonPath({ ...common, packaged: true })).toBe(path.join("/R", "biometric", "vex_biometric.node"));
    expect(biometricAddonPath({ ...common, packaged: false })).toBe(
      path.join("/A", "resources", "biometric-arm64", "vex_biometric.node"),
    );
  });

  it("is not offered on Linux and says so without touching the disk", () => {
    resetBiometricAddonForTests();
    expect(
      loadBiometricAddon({ platform: "linux", arch: "x64", packaged: true, resourcesPath: "/nope", appPath: "/nope" }),
    ).toEqual({ ok: false, reason: "not_offered" });
    resetBiometricAddonForTests();
  });

  it("tells a dev tree without the addon apart from a broken package", () => {
    resetBiometricAddonForTests();
    const missing = { platform: "darwin" as const, arch: "arm64", resourcesPath: "/nope", appPath: "/nope" };
    expect(loadBiometricAddon({ ...missing, packaged: false })).toEqual({ ok: false, reason: "not_built" });
    resetBiometricAddonForTests();
    expect(loadBiometricAddon({ ...missing, packaged: true })).toEqual({ ok: false, reason: "load_failed" });
    resetBiometricAddonForTests();
  });
});

describe("addon shape", () => {
  const fn = (): undefined => undefined;

  it("accepts a module only with its platform tag and every function", () => {
    expect(asBiometricAddon({ platform: "darwin", status: fn, seal: fn, unseal: fn, discard: fn }, "darwin")).not.toBeNull();
    expect(asBiometricAddon({ platform: "darwin", status: fn, seal: fn, unseal: fn }, "darwin")).toBeNull();
    expect(asBiometricAddon({ platform: "win32", status: fn, enroll: fn, unseal: fn, remove: fn }, "darwin")).toBeNull();
    expect(asBiometricAddon({ platform: "win32", status: fn, enroll: fn, unseal: fn, remove: fn }, "win32")).not.toBeNull();
    expect(asBiometricAddon(null, "darwin")).toBeNull();
  });

  it("accepts a macOS addon with or without the silent Touch ID entries", () => {
    const silent = asBiometricAddon(
      { platform: "darwin", status: fn, seal: fn, unseal: fn, discard: fn, unsealEmbedded: fn, moveEmbedded: fn, cancelEmbedded: fn },
      "darwin",
    );
    expect(silent?.platform === "darwin" && typeof silent.unsealEmbedded).toBe("function");
    const older = asBiometricAddon({ platform: "darwin", status: fn, seal: fn, unseal: fn, discard: fn }, "darwin");
    expect(older?.platform === "darwin" && older.unsealEmbedded).toBeUndefined();
  });

  it("reads only known codes off a native error", () => {
    expect(nativeCodeOf(Object.assign(new Error("x"), { code: "cancelled" }))).toBe("cancelled");
    expect(nativeCodeOf(Object.assign(new Error("x"), { code: "embedded_unavailable" }))).toBe("embedded_unavailable");
    expect(nativeCodeOf(Object.assign(new Error("x"), { code: "ENOENT" }))).toBe("error");
    expect(nativeCodeOf("cancelled")).toBe("error");
  });
});

const REAL_ADDON = path.join(APP_ROOT, "resources", `biometric-${process.arch}`, BIOMETRIC_ADDON_FILE);

describe.skipIf(process.platform !== "darwin" || !existsSync(REAL_ADDON))("the real macOS addon (built by build:biometric)", () => {
  it("answers status() and refuses a non-interactive seal without a touch", async () => {
    const addon = asBiometricAddon(createRequire(import.meta.url)(REAL_ADDON), "darwin");
    expect(addon?.platform).toBe("darwin");
    if (addon === null || addon.platform !== "darwin") return;
    const status = addon.status();
    expect(status.kind).toBe("touch_id");
    let sealed;
    try {
      sealed = addon.seal("dummy, not a password", "run a Vex test", { interactive: false });
    } catch (cause) {
      // A Mac without a Secure Enclave (a CI VM) cannot seal at all.
      expect(status.available).toBe(false);
      expect(nativeCodeOf(cause)).toBe("seal_failed");
      return;
    }
    await expect(addon.unseal(sealed)).rejects.toMatchObject({
      code: status.available ? "not_interactive" : expect.any(String),
    });
    // The silent entry with no window refuses before any view or evaluation.
    await expect(
      addon.unsealEmbedded?.(sealed, Buffer.alloc(8), { x: 0, y: 0, width: 56, height: 56 }),
    ).rejects.toMatchObject({ code: "embedded_unavailable" });
    addon.cancelEmbedded?.();
    addon.discard(sealed);
  });
});
