/**
 * The Touch ID / Windows Hello addon (`native/biometric`), loaded and checked.
 *
 * Main process only. The addon is first-party and ships outside the asar at
 * `<resources>/biometric/vex_biometric.node` (packaged) or
 * `vex-app/resources/biometric-<arch>/vex_biometric.node` (dev, built by
 * `pnpm dev`'s predev). `scripts/biometric-addon-artifact.mjs` owns those
 * names; `native.test.ts` pins these copies to it.
 *
 * What a load can come back as:
 *   - `not_offered`  Linux, or any platform the addon is not built for
 *   - `not_built`    a dev tree whose predev build was skipped (no toolchain)
 *   - `load_failed`  the file is there and would not load or has the wrong shape
 *
 * Every exported function is checked for type before the module is used, so a
 * stale or foreign file fails closed here instead of at the first unlock.
 */

import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { log } from "../../logger/index.js";

export const BIOMETRIC_ADDON_FILE = "vex_biometric.node";
export const PACKAGED_BIOMETRIC_SUBPATH = "biometric";

/** An addon refusal, as the addon codes it. */
export type BiometricNativeCode =
  | "cancelled"
  | "failed"
  | "lockout"
  | "invalidated"
  | "unavailable"
  | "not_interactive"
  | "busy"
  | "invalid_argument"
  | "seal_failed"
  | "embedded_unavailable"
  | "error";

const NATIVE_CODES: ReadonlySet<string> = new Set<BiometricNativeCode>([
  "cancelled",
  "failed",
  "lockout",
  "invalidated",
  "unavailable",
  "not_interactive",
  "busy",
  "invalid_argument",
  "seal_failed",
  "embedded_unavailable",
  "error",
]);

/** The code on an addon error, or `error` for anything else. */
export function nativeCodeOf(cause: unknown): BiometricNativeCode {
  if (typeof cause === "object" && cause !== null && "code" in cause) {
    const code = cause.code;
    if (typeof code === "string" && NATIVE_CODES.has(code)) {
      // The set holds exactly the union's members.
      return code as BiometricNativeCode;
    }
  }
  return "error";
}

/**
 * The raw error behind an addon refusal, for the log only: on macOS the
 * LAError (or OSStatus) domain and number, e.g. `com.apple.LocalAuthentication`
 * and -4. Never secret; absent when Vex itself answered (its own cancel).
 */
export interface NativeErrorDetail {
  readonly laDomain: string;
  readonly laCode: number;
}

/** The raw error on an addon refusal, when it carries one. */
export function nativeDetailOf(cause: unknown): NativeErrorDetail | null {
  if (typeof cause !== "object" || cause === null) return null;
  const laDomain: unknown = Reflect.get(cause, "laDomain");
  const laCode: unknown = Reflect.get(cause, "laCode");
  if (typeof laDomain !== "string" || typeof laCode !== "number" || !Number.isFinite(laCode)) return null;
  return { laDomain, laCode };
}

export interface NativeBiometricStatus {
  readonly available: boolean;
  readonly reason: string | null;
  readonly kind: "touch_id" | "windows_hello";
  readonly stateHash: string | null;
}

/** An opaque native handle: the Secure Enclave key and its ciphertext. */
export interface SealedHandle {
  readonly __sealed: unique symbol;
}

/** Where the embedded Touch ID glyph goes: the window content's points, from its top-left. */
export interface EmbeddedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface MacBiometricAddon {
  readonly platform: "darwin";
  status(): NativeBiometricStatus;
  seal(secret: string, reason: string, options?: { readonly interactive: boolean }): SealedHandle;
  unseal(sealed: SealedHandle): Promise<string>;
  discard(sealed: SealedHandle): void;
  /**
   * The silent Touch ID (macOS 12+): Apple's embedded view over `rect` in the
   * window whose content NSView is `contentView`
   * (`BrowserWindow.getNativeWindowHandle()`), and no system sheet. Optional:
   * an addon built before it lacks it, and the sheet (`unseal`) stands in.
   */
  unsealEmbedded?(sealed: SealedHandle, contentView: Buffer, rect: EmbeddedRect): Promise<string>;
  moveEmbedded?(rect: EmbeddedRect): void;
  /**
   * Answers the waiting embedded unseal `cancelled` and hides the glyph; the
   * seal AND its pending evaluation stay, for the next `unsealEmbedded` to adopt.
   */
  cancelEmbedded?(): void;
  /** True while an evaluation is pending on `sealed`: the next `unsealEmbedded` adopts it. */
  embeddedPending?(sealed: SealedHandle): boolean;
}

export interface WinBiometricAddon {
  readonly platform: "win32";
  status(): Promise<NativeBiometricStatus>;
  enroll(secret: string): Promise<Uint8Array>;
  unseal(record: Uint8Array): Promise<string>;
  remove(): Promise<void>;
}

export type BiometricAddon = MacBiometricAddon | WinBiometricAddon;

export type BiometricAddonLoad =
  | { readonly ok: true; readonly addon: BiometricAddon }
  | { readonly ok: false; readonly reason: "not_offered" | "not_built" | "load_failed" };

export interface AddonLocation {
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly packaged: boolean;
  readonly resourcesPath: string;
  readonly appPath: string;
}

export function biometricAddonPath(location: AddonLocation): string {
  return location.packaged
    ? path.join(location.resourcesPath, PACKAGED_BIOMETRIC_SUBPATH, BIOMETRIC_ADDON_FILE)
    : path.join(location.appPath, "resources", `biometric-${location.arch}`, BIOMETRIC_ADDON_FILE);
}

function hasFunctions(value: object, names: ReadonlyArray<string>): boolean {
  return names.every((name) => name in value && typeof Reflect.get(value, name) === "function");
}

/** The module's shape, checked: the platform tag and every function it must export. */
export function asBiometricAddon(value: unknown, platform: NodeJS.Platform): BiometricAddon | null {
  if (typeof value !== "object" || value === null) return null;
  const tag = Reflect.get(value, "platform");
  if (platform === "darwin" && tag === "darwin" && hasFunctions(value, ["status", "seal", "unseal", "discard"])) {
    // Shape checked above: the tag and the four functions the type names.
    return value as MacBiometricAddon;
  }
  if (platform === "win32" && tag === "win32" && hasFunctions(value, ["status", "enroll", "unseal", "remove"])) {
    return value as WinBiometricAddon;
  }
  return null;
}

let cached: BiometricAddonLoad | null = null;

export function loadBiometricAddon(location: AddonLocation): BiometricAddonLoad {
  if (cached !== null) return cached;
  cached = loadUncached(location);
  return cached;
}

function loadUncached(location: AddonLocation): BiometricAddonLoad {
  if (location.platform !== "darwin" && location.platform !== "win32") return { ok: false, reason: "not_offered" };
  const file = biometricAddonPath(location);
  if (!existsSync(file)) {
    if (location.packaged) log.warn("[biometric] the packaged addon is missing");
    return { ok: false, reason: location.packaged ? "load_failed" : "not_built" };
  }
  try {
    const required: unknown = createRequire(import.meta.url)(file);
    const addon = asBiometricAddon(required, location.platform);
    if (addon === null) {
      log.warn("[biometric] the addon has an unexpected shape");
      return { ok: false, reason: "load_failed" };
    }
    return { ok: true, addon };
  } catch (cause) {
    log.warn("[biometric] the addon did not load", cause instanceof Error ? cause.message : String(cause));
    return { ok: false, reason: "load_failed" };
  }
}

/** Tests only. */
export function resetBiometricAddonForTests(): void {
  cached = null;
}
