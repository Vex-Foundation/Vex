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
 * node-gyp is the lockfile's own copy (hoisted, a dependency of
 * @electron/rebuild), else the one pnpm names in `npm_config_node_gyp`, else
 * the copy npm bundles with Node; no dependency is added for it. Every built file's
 * own header is checked against the arch it was built for before it is staged.
 */

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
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
    // The lockfile's own copy (hoisted; @electron/rebuild depends on it).
    // First, because pnpm's bundled node-gyp (11.5 under pnpm 10.32) does not
    // know Visual Studio 2026, the only one on GitHub's windows-latest image.
    path.join(appRoot, "node_modules", "node-gyp", "bin", "node-gyp.js"),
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

/**
 * Windows: name the Visual Studio install for node-gyp up front. node-gyp's
 * own search runs PowerShell's VSSetup module, whose JSON on a CI runner with
 * many Visual Studio components overflows node-gyp's child-process buffer
 * (ERR_CHILD_PROCESS_STDIO_MAXBUFFER) and it then reports no Visual Studio at
 * all. node-gyp first honours a Developer Command Prompt's VCINSTALLDIR,
 * VSCMD_VER and WindowsSDKVersion, so the script sets them from vswhere when
 * they are not set already. Anywhere else, or when vswhere is missing, it
 * changes nothing and node-gyp searches as before.
 */
function msvcEnv() {
  if (process.platform !== "win32" || process.env.VCINSTALLDIR) return {};
  const programFilesX86 = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
  const vswhere = path.join(programFilesX86, "Microsoft Visual Studio", "Installer", "vswhere.exe");
  if (!existsSync(vswhere)) return {};
  const ask = (property) => {
    const result = spawnSync(
      vswhere,
      ["-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", property],
      { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
    if (result.status !== 0 || typeof result.stdout !== "string") return "";
    return result.stdout.trim().split(/\r?\n/)[0] ?? "";
  };
  const installationPath = ask("installationPath");
  const installationVersion = ask("installationVersion");
  if (installationPath.length === 0 || installationVersion.length === 0) return {};
  const env = { VCINSTALLDIR: `${path.join(installationPath, "VC")}${path.sep}`, VSCMD_VER: installationVersion };
  const sdkInclude = path.join(programFilesX86, "Windows Kits", "10", "Include");
  if (existsSync(sdkInclude)) {
    const sdks = readdirSync(sdkInclude)
      .filter((name) => /^10\.0\.\d+\.\d+$/.test(name))
      .sort((a, b) => Number(a.split(".")[2]) - Number(b.split(".")[2]));
    const latest = sdks.at(-1);
    if (latest !== undefined) env.WindowsSDKVersion = `${latest}\\`;
  }
  console.log(`[biometric-addon] Visual Studio ${installationVersion} at ${installationPath}${env.WindowsSDKVersion ? `, SDK ${env.WindowsSDKVersion}` : ""}`);
  return env;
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
    { stdio: "inherit", env: { ...process.env, ...msvcEnv(), npm_config_arch: arch } },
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
