/**
 * Load probe for the Touch ID / Windows Hello addon: prove the staged
 * `resources/biometric-<arch>/vex_biometric.node` loads INSIDE Electron and,
 * on a Mac, that the Secure Enclave refuses to open a sealed secret without a
 * touch.
 *
 *   pnpm --dir vex-app probe:biometric
 *   pnpm --dir vex-app probe:biometric -- --packaged   # a dist-electron app's copy
 *
 * NEVER PROMPTS and never touches the vault. On macOS it seals a fixed dummy
 * string under a fresh, non-permanent Secure Enclave key whose context may not
 * show UI (`interactive: false`), then asks the enclave to open it: the only
 * passing answer is a refusal (`not_interactive`). Nothing is written to any
 * keychain or file; the key dies with this process. On Windows it loads the
 * addon and reads `status()` (Windows Hello needs a person at the machine for
 * anything more). Linux is not offered and the probe says so. A Mac with no
 * Secure Enclave (a hosted CI VM) proves the load and names the skipped round
 * trip.
 *
 * On macOS it also checks the silent Touch ID entry (`unsealEmbedded`) without
 * showing anything: handed a null window handle it must refuse with
 * `embedded_unavailable` for want of a window, which proves it runs on the
 * Cocoa main thread (off it, the refusal names the thread instead) and never
 * attaches a view or starts an evaluation: `embeddedPending` stays false
 * before and after. The refusal without a touch must carry the raw LAError
 * (`laDomain`, `laCode` -1004), the detail main logs for every silent touch.
 *
 * Exits 0 on success, non-zero with a diagnostic on any failure.
 */

import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";

import { BIOMETRIC_ADDON_FILE, PACKAGED_BIOMETRIC_SUBPATH, biometricAddonShipsOn, stagedBiometricAddon } from "./biometric-addon-artifact.mjs";
import { discoverPayloads } from "./native-payload-contract.mjs";

const require = createRequire(import.meta.url);
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DUMMY = "vex-biometric-probe-dummy-not-a-password";

function addonPath() {
  if (!process.argv.includes("--packaged")) return stagedBiometricAddon(appRoot, process.arch);
  const payload = discoverPayloads(appRoot).find(
    (candidate) => candidate.target.platform === process.platform && candidate.target.arch === process.arch,
  );
  if (payload === undefined) throw new Error("no packaged app for this host under dist-electron/");
  return path.join(payload.resources, PACKAGED_BIOMETRIC_SUBPATH, BIOMETRIC_ADDON_FILE);
}

async function probe() {
  if (!biometricAddonShipsOn(process.platform)) {
    console.log(`[probe:biometric] not offered on ${process.platform}; nothing to load`);
    return;
  }
  const file = addonPath();
  if (!existsSync(file)) throw new Error(`addon missing at ${file}; run build:biometric first`);
  const addon = require(file);
  console.log(`[probe:biometric] loaded ${path.relative(appRoot, file)} in Electron ${process.versions.electron} (${process.platform}-${process.arch})`);
  const status = await addon.status();
  console.log(`[probe:biometric] status: available=${status.available} reason=${status.reason ?? "none"} kind=${status.kind}`);

  if (process.platform !== "darwin") return;
  let sealed;
  try {
    sealed = addon.seal(DUMMY, "run the Vex biometric probe", { interactive: false });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    // A hosted CI Mac is a VM with no Secure Enclave. Named, never silent; a
    // Mac that HAS Touch ID must not land here.
    if (code === "seal_failed" && !status.available) {
      console.log("[probe:biometric] no Secure Enclave on this machine: enclave round trip SKIPPED (load proven)");
      return;
    }
    throw error;
  }
  console.log("[probe:biometric] sealed a dummy string under a non-permanent Secure Enclave key (no prompt)");
  try {
    const opened = await addon.unseal(sealed);
    throw new Error(`the enclave opened the seal WITHOUT a touch (${opened === DUMMY ? "dummy returned" : "unexpected value"})`);
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    // The opening must be refused. On a Mac with Touch ID the refusal must be
    // the one that says "a touch was needed"; a Mac without biometrics may
    // refuse for that reason instead, which is still a refusal.
    if (typeof code !== "string" || (status.available && code !== "not_interactive")) throw error;
    const laDomain = Reflect.get(error, "laDomain");
    const laCode = Reflect.get(error, "laCode");
    if (status.available && (laDomain !== "com.apple.LocalAuthentication" || laCode !== -1004)) {
      throw new Error(`the refusal does not carry its LAError (laDomain=${String(laDomain)} laCode=${String(laCode)})`);
    }
    console.log(`[probe:biometric] unseal without a touch: refused (${code}, laDomain=${String(laDomain)} laCode=${String(laCode)}), as required`);
  }
  try {
    await probeEmbedded(addon, sealed);
  } finally {
    addon.discard(sealed);
  }
}

async function probeEmbedded(addon, sealed) {
  if (typeof addon.unsealEmbedded !== "function") throw new Error("the addon has no unsealEmbedded");
  if (typeof addon.embeddedPending !== "function") throw new Error("the addon has no embeddedPending");
  if (addon.embeddedPending(sealed) !== false) throw new Error("a fresh seal reports an evaluation pending");
  try {
    await addon.unsealEmbedded(sealed, Buffer.alloc(8), { x: 0, y: 0, width: 56, height: 56 });
    throw new Error("unsealEmbedded opened the seal with no window");
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    const message = error instanceof Error ? error.message : String(error);
    if (code !== "embedded_unavailable" || message !== "no window to host the view") throw error;
    console.log("[probe:biometric] unsealEmbedded with no window: refused on the main thread, no view and no prompt");
  }
  if (addon.embeddedPending(sealed) !== false) throw new Error("a refused unsealEmbedded left an evaluation pending");
  console.log("[probe:biometric] embeddedPending: false before and after the refusal (no evaluation started)");
  addon.cancelEmbedded();
}

app.whenReady().then(async () => {
  try {
    await probe();
    console.log("[probe:biometric] OK");
    app.exit(0);
  } catch (error) {
    console.error(`[probe:biometric] FAILED: ${error instanceof Error ? error.message : String(error)}`);
    app.exit(1);
  }
});
