/**
 * Build the Touch ID / Windows Hello addon (`native/biometric`) with node-gyp
 * against this repo's Electron headers, and stage one `.node` per arch into
 * `resources/biometric-<arch>/` for electron-builder's `extraResources`.
 *
 *   node scripts/build-biometric-addon.mjs                  # every arch this platform packages
 *   node scripts/build-biometric-addon.mjs --current-arch   # this host's arch only (dev)
 *   node scripts/build-biometric-addon.mjs --current-arch --soft
 *
 * `--soft` is for `pnpm dev`: a machine without a C++ toolchain still starts
 * Vex, and the Vault switch then says this build has no Touch ID. Packaging is
 * never soft: a macOS or Windows package without the addon fails here.
 *
 * Linux is not offered. The script stages nothing there and exits 0.
 *
 * node-gyp is the copy npm bundles with Node (or the one pnpm names in
 * `npm_config_node_gyp`); no dependency is added for it. Every built file's
 * own header is checked against the arch it was built for before it is staged.
 */

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  BIOMETRIC_ADDON_FILE,
  BIOMETRIC_ARCHES,
  biometricAddonShipsOn,
  stagedBiometricAddon,
  stagedBiometricDir,
} from "./biometric-addon-artifact.mjs";
import { GO_ARCH_BY_ELECTRON_ARCH, GOOS_BY_ELECTRON_PLATFORM, inspectExecutable } from "./bridge-artifact.mjs";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const addonDir = path.join(appRoot, "native", "biometric");
const args = new Set(process.argv.slice(2));
const soft = args.has("--soft");
const currentOnly = args.has("--current-arch");

function fail(message) {
  if (soft) {
    console.warn(`[biometric-addon] skipped: ${message}`);
    console.warn("[biometric-addon] Vex still runs; Settings > Vault says this build has no Touch ID / Windows Hello.");
    process.exit(0);
  }
  console.error(`[biometric-addon] ${message}`);
  process.exit(1);
}

function electronVersion() {
  const installed = path.join(appRoot, "node_modules", "electron", "package.json");
  if (existsSync(installed)) return JSON.parse(readFileSync(installed, "utf8")).version;
  const declared = JSON.parse(readFileSync(path.join(appRoot, "package.json"), "utf8")).devDependencies?.electron;
  if (typeof declared === "string" && /^\d+\.\d+\.\d+$/.test(declared)) return declared;
  return fail("cannot tell which Electron to build against (node_modules/electron is missing)");
}

function nodeGypScript() {
  const candidates = [
    process.env.npm_config_node_gyp,
    // npm's bundled copy, beside the running Node.
    path.join(path.dirname(process.execPath), "..", "lib", "node_modules", "npm", "node_modules", "node-gyp", "bin", "node-gyp.js"),
    path.join(path.dirname(process.execPath), "node_modules", "npm", "node_modules", "node-gyp", "bin", "node-gyp.js"),
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.length > 0 && existsSync(candidate)) return candidate;
  }
  return fail("node-gyp not found (looked for npm's bundled copy beside Node)");
}

function buildOne(arch, gyp, electron) {
  console.log(`[biometric-addon] building ${process.platform}-${arch} against Electron ${electron}`);
  const result = spawnSync(
    process.execPath,
    [
      gyp,
      "rebuild",
      `--directory=${addonDir}`,
      "--runtime=electron",
      `--target=${electron}`,
      "--dist-url=https://electronjs.org/headers",
      `--arch=${arch}`,
    ],
    { stdio: "inherit", env: { ...process.env, npm_config_arch: arch } },
  );
  if (result.status !== 0) fail(`node-gyp failed for ${process.platform}-${arch} (exit ${result.status ?? "signal"})`);

  const built = path.join(addonDir, "build", "Release", BIOMETRIC_ADDON_FILE);
  let found;
  try {
    found = inspectExecutable(built);
  } catch (error) {
    fail(`built addon unreadable: ${error instanceof Error ? error.message : String(error)}`);
  }
  const wantOs = GOOS_BY_ELECTRON_PLATFORM[process.platform];
  const wantArch = GO_ARCH_BY_ELECTRON_ARCH[arch];
  if (found.goos !== wantOs || found.arch !== wantArch) {
    fail(`built addon header says ${found.goos}/${found.arch}, wanted ${wantOs}/${wantArch}`);
  }
  // Clear first: the staged directory is exactly what ships.
  rmSync(stagedBiometricDir(appRoot, arch), { recursive: true, force: true });
  mkdirSync(stagedBiometricDir(appRoot, arch), { recursive: true });
  copyFileSync(built, stagedBiometricAddon(appRoot, arch));
  console.log(`[biometric-addon] staged ${path.relative(appRoot, stagedBiometricAddon(appRoot, arch))} (${found.format} ${found.goos}/${found.arch})`);
}

function main() {
  if (!biometricAddonShipsOn(process.platform)) {
    console.log(`[biometric-addon] not offered on ${process.platform}; nothing to build`);
    return;
  }
  const arches = currentOnly ? [process.arch] : BIOMETRIC_ARCHES[process.platform];
  if (!arches.includes(process.arch) && currentOnly) fail(`unsupported host arch ${process.arch}`);
  const gyp = nodeGypScript();
  const electron = electronVersion();
  for (const arch of arches) buildOne(arch, gyp, electron);
}

main();
