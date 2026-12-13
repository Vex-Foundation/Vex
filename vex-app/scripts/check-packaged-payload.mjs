#!/usr/bin/env node
/**
 * The PACKAGED PAYLOAD gate: what electron-builder actually produced, not what
 * the config says it should have.
 *
 * Every other native check in this repository reads node_modules or greps a
 * YAML file. Neither can see the failure that matters: a glob that matches
 * nothing is not an error to electron-builder, a `files` exclusion that misses
 * pnpm's store layout silently ships the file anyway, and Electron's smart-ASAR
 * fallback can make a mispackaged native module keep working on the developer's
 * platform while failing on a signed macOS build. So this runs over the real
 * `--dir` tree and asserts three things per packaged app:
 *
 *   1. the SELECTED native candidates are present, UNPACKED (outside app.asar,
 *      where they can be dlopen'd), architecture-correct for the arch that app
 *      was packaged for, and still executable where that matters;
 *   2. the EXCLUDED candidates are ABSENT - from the asar's file list and from
 *      the unpacked tree alike. This is the assertion that makes
 *      "one loadable candidate per module" a fact rather than an intention:
 *      node-pty searches build/Release BEFORE prebuilds/, so a build/ surviving
 *      into the payload silently demotes the reviewed, signed artifact;
 *   3. nothing outside the reviewed paths carries a stray `.node`;
 *   4. (CLI only, POST-SIGNING) the Lighter signer helpers are present and, in
 *      an app that is itself signed, carry a valid platform signature - the
 *      failure `build/afterPack.mjs` cannot see, because it runs before
 *      codesign.
 *   5. (CLI only, POST-SIGNING) the native runtime trees under `postgres/` and
 *      `llama/` are still exactly the lock-pinned files, and in a signed app
 *      every Mach-O and PE among them carries a valid signature.
 *
 * One nuance in (1): a module that is OPTIONAL with a working fallback
 * (bufferutil, utf-8-validate - see native-payload-contract.mjs) may be absent
 * for a target its upstream publishes no prebuild for. That is reported as a
 * named DEGRADE rather than a failure. Anything actually shipped is still held
 * to the full present-unpacked-arch-correct contract.
 *
 * The architecture check reads each binary's own ELF/Mach-O/PE header through
 * `inspectExecutable`, so a macOS x64 bundle that quietly received arm64
 * artifacts fails here rather than on a user's machine.
 *
 * TWO ENTRY POINTS, one body. `checkPayload(appOutDir, platform, arch)` is the
 * importable core: build/afterPack.mjs calls it per packaged app with the
 * target electron-builder actually packaged for, which is what puts this
 * contract on the PRODUCTION path - the release workflow packages and uploads
 * in one `--publish always` invocation and never gets to run a separate CLI
 * gate, so a violation caught only by the CLI would already be on GitHub.
 *
 * Run the CLI: `pnpm --dir vex-app check:package` after `electron-builder --dir`
 * (wired into the `package` script). Give it `--payload <dir>` to point at one
 * specific packaged app; with no argument it checks every packaged app it finds
 * under dist-electron/ and FAILS if there are none - a gate that silently
 * skips is not a gate.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync, constants } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import asar from "@electron/asar";

import {
  GO_ARCH_BY_ELECTRON_ARCH,
  GOOS_BY_ELECTRON_PLATFORM,
  inspectExecutable,
} from "./bridge-artifact.mjs";
import {
  discoverPayloads,
  FORBIDDEN_PAYLOAD_FRAGMENTS,
  nodePtyPrebuildDir,
  parcelWatcherPackageName,
  PAYLOAD_DIR_TARGETS,
  resolvePayload,
  resolvePayloadForTarget,
  UNDECIDED_NATIVE_MODULES,
  WS_ACCELERATOR_MODULES,
  wsAcceleratorPrebuildDir,
} from "./native-payload-contract.mjs";
import {
  BIOMETRIC_ADDON_FILE,
  biometricAddonShipsOn,
  PACKAGED_BIOMETRIC_SUBPATH,
} from "./biometric-addon-artifact.mjs";
import {
  assertPackagedWindowsSignerBytes,
  builtLighterSignerDir,
  lighterSignerBinaryName,
  lighterSignerTargetsForPlatform,
  PACKAGED_LIGHTER_SIGNER_SUBPATH,
  readLighterSignerDigests,
} from "./lighter-signer-artifact.mjs";
import {
  evaluateNativeRuntimeTree,
  fetchedNativeRuntimeDir,
  NATIVE_RUNTIME_COMPONENTS,
  nativeRuntimeTargetFor,
  packagedNativeRuntimeDirs,
  readFetchedListing,
  readNativeRuntimeLock,
} from "./native-runtime-artifact.mjs";

/** This repository's `vex-app/`, resolved from this file rather than the CWD. */
const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const RED = "\x1b[31m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const RESET = "\x1b[0m";

/** Every path inside app.asar, POSIX-normalised and relative to the archive root. */
function asarEntries(archive) {
  return asar.listPackage(archive, { isPack: false }).map((entry) => entry.replace(/^[/\\]/, "").split(path.sep).join("/"));
}

/** Every file under a directory, relative and POSIX-normalised. */
function walkFiles(dir, base = dir, found = []) {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, base, found);
    else found.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return found;
}

/**
 * One native artifact: it exists at the reviewed path, and its own header
 * agrees with the arch this app was packaged for.
 */
function assertArtifact(file, label, target, issues, { executable = false } = {}) {
  if (!existsSync(file)) {
    issues.push(`${label}: MISSING from the payload at ${file}`);
    return;
  }
  const expectedGoos = GOOS_BY_ELECTRON_PLATFORM[target.platform];
  const expectedArch = GO_ARCH_BY_ELECTRON_ARCH[target.arch];
  try {
    const found = inspectExecutable(file);
    if (found.goos !== expectedGoos || found.arch !== expectedArch) {
      issues.push(
        `${label}: header says ${found.goos}/${found.arch}, this app was packaged for ${expectedGoos}/${expectedArch}`
      );
    }
  } catch (error) {
    issues.push(`${label}: ${error.message}`);
  }
  // Windows has no POSIX permission bits, and a payload built ON Windows would
  // fail this for a reason unrelated to the artifact.
  if (executable && process.platform !== "win32") {
    const mode = statSync(file).mode;
    if ((mode & constants.S_IXUSR) === 0) {
      issues.push(`${label}: lost its executable bit in packaging (mode ${(mode & 0o777).toString(8)})`);
    }
  }
}

function inspectPayload(payload) {
  const { target, resources } = payload;
  const issues = [];
  /** Tolerated, NAMED losses of an optional capability. Never silent. */
  const degraded = [];

  const archive = path.join(resources, "app.asar");
  const unpacked = path.join(resources, "app.asar.unpacked");
  if (!existsSync(archive)) {
    issues.push(`no app.asar at ${archive}`);
    return { issues, undecided: [], degraded };
  }
  if (!existsSync(unpacked)) {
    issues.push(
      `no app.asar.unpacked at ${unpacked}; every native module is inside the `
        + "archive, where it cannot be dlopen'd"
    );
    return { issues, undecided: [], degraded };
  }

  const unpackedModules = path.join(unpacked, "node_modules");

  // 1a. node-pty: the SELECTED prebuild for this target, unpacked.
  const prebuildDir = path.join(unpackedModules, ...nodePtyPrebuildDir(target.platform, target.arch).split("/"));
  if (target.platform === "win32") {
    // node-pty 1.2.0-beta.15 ships ConPTY on Windows: no pty.node there.
    for (const name of ["conpty.node", "conpty_console_list.node"]) {
      assertArtifact(path.join(prebuildDir, name), `node-pty ${name}`, target, issues);
    }
  } else {
    assertArtifact(path.join(prebuildDir, "pty.node"), "node-pty pty.node", target, issues);
  }
  if (target.platform === "darwin") {
    // The executable node-pty forks to set up the child's controlling
    // terminal. It must keep its exec bit through packaging, and it is the
    // artifact `mac.binaries` signs - a different path here than in the
    // signing list would ship it unsigned into a hardened runtime.
    assertArtifact(path.join(prebuildDir, "spawn-helper"), "node-pty spawn-helper", target, issues, {
      executable: true,
    });
  }

  // 1b. @parcel/watcher: the SELECTED per-platform package, unpacked. Its
  // absence is fatal by design - the parent's source build is excluded from the
  // payload, so there is deliberately nothing left to degrade to. On macOS this
  // is what turns "pnpm installed only the host arch's optional package" into a
  // red build instead of an app that silently cannot watch files.
  const watcherPackage = parcelWatcherPackageName(target.platform, target.arch);
  assertArtifact(
    path.join(unpackedModules, ...watcherPackage.split("/"), "watcher.node"),
    `${watcherPackage}/watcher.node`,
    target,
    issues
  );

  // 1c. bufferutil / utf-8-validate: the SELECTED prebuild for this target,
  // unpacked - WHEN the module made it into the payload at all. These are `ws`
  // accelerators with a pure-JS fallback, and their prebuilds cover only
  // darwin-x64/arm64, linux-x64 and win32-x64/ia32, so a linux-arm64 or
  // win32-arm64 package legitimately has none and runs the fallback. That is a
  // named DEGRADE, printed every run, not a failure - the opposite of
  // @parcel/watcher above, which has nothing to degrade to. What is NOT
  // tolerated is a present-but-wrong artifact: anything that IS shipped is held
  // to the same arch contract as every other selected candidate.
  for (const { packageName, binary } of WS_ACCELERATOR_MODULES) {
    const moduleRoot = path.join(unpackedModules, packageName);
    const file = path.join(
      unpackedModules,
      ...wsAcceleratorPrebuildDir(packageName, target.platform, target.arch).split("/"),
      binary
    );
    if (!existsSync(moduleRoot)) {
      degraded.push(`${packageName}: not in this payload at all; ws uses its pure-JS path`);
      continue;
    }
    if (!existsSync(file)) {
      degraded.push(
        `${packageName}: no prebuild published for ${target.platform}-${target.arch}; `
          + "ws uses its pure-JS path"
      );
      continue;
    }
    assertArtifact(file, `${packageName} ${binary}`, target, issues);
  }

  // 1d. The Touch ID / Windows Hello addon (first-party, `native/biometric`):
  // present and arch-correct where it ships, ABSENT where it is not offered.
  // electron-builder only warns on a missing extraResources source, so this
  // is what turns a forgotten `build:biometric` into a red build rather than a
  // Vault switch that silently never appears.
  const biometricDir = path.join(resources, PACKAGED_BIOMETRIC_SUBPATH);
  if (biometricAddonShipsOn(target.platform)) {
    assertArtifact(path.join(biometricDir, BIOMETRIC_ADDON_FILE), `biometric ${BIOMETRIC_ADDON_FILE}`, target, issues);
  } else if (existsSync(biometricDir) && walkFiles(biometricDir).length > 0) {
    issues.push(
      `${PACKAGED_BIOMETRIC_SUBPATH}/: the biometric addon is not offered on ${target.platform}, `
        + `but the payload carries ${walkFiles(biometricDir).join(", ")}`
    );
  }

  // 2. The EXCLUDED candidates are absent from BOTH halves of the payload.
  const archiveEntries = asarEntries(archive);
  const unpackedEntries = walkFiles(unpacked);
  for (const [where, entries] of [
    ["app.asar", archiveEntries],
    ["app.asar.unpacked", unpackedEntries],
  ]) {
    for (const fragment of FORBIDDEN_PAYLOAD_FRAGMENTS) {
      const hits = entries.filter((entry) => entry.includes(fragment));
      if (hits.length > 0) {
        issues.push(
          `${where}: ${hits.length} path(s) under a NON-selected native candidate \`${fragment}\` `
            + `(e.g. ${hits[0]}).\n      node-pty and node-gyp-build both search build/Release BEFORE `
            + "prebuilds/, so this artifact would load INSTEAD of the reviewed, unpacked, signed one. Check "
            + "`npmRebuild: false` and the `files` exclusions in the electron-builder profile."
        );
      }
    }
  }

  // 3. No stray native binary outside the reviewed directories. Catches a new
  // native dependency arriving without a packaging decision. Modules already
  // named in UNDECIDED_NATIVE_MODULES are warned about rather than failed - see
  // that constant for why, and for the direction of travel.
  const reviewedPrefixes = [
    "node_modules/node-pty/prebuilds/",
    "node_modules/@parcel/watcher-",
    ...WS_ACCELERATOR_MODULES.map(({ packageName }) => `node_modules/${packageName}/prebuilds/`),
  ];
  const unreviewed = unpackedEntries.filter(
    (entry) => entry.endsWith(".node") && !reviewedPrefixes.some((prefix) => entry.startsWith(prefix))
  );
  const strays = unreviewed.filter(
    (entry) => !UNDECIDED_NATIVE_MODULES.some((prefix) => entry.startsWith(prefix))
  );
  const undecided = unreviewed.filter((entry) => !strays.includes(entry));
  if (strays.length > 0) {
    issues.push(
      `app.asar.unpacked carries unreviewed native binaries: ${strays.join(", ")}.\n`
        + "      Give each one a candidate decision in scripts/native-payload-contract.mjs "
        + "(and a mac signing entry if it is a bare executable)."
    );
  }

  return { issues, undecided, degraded };
}


// ── Post-signing: the Lighter signer helper's own signature ─────────────────

/**
 * Is this file signed, and does its signature verify?
 *
 * Returns `{ verified, detail }`. `verified: false` with a detail is a real
 * answer from the platform tool; a tool that is missing throws, because a gate
 * that silently degrades to "fine" when it cannot look is worse than no gate.
 *
 * Exported because it is the ONE answer in this repository to "does this file
 * carry a valid platform signature": `build/afterPack.mjs` asks the same
 * question about the Windows helper, which electron-builder signs while COPYING
 * it into resources, before afterPack runs. A second implementation there is
 * how one gate would accept what the other rejects.
 *
 * It is also the seam the tests fake: a Linux runner has neither `codesign` nor
 * `Get-AuthenticodeSignature`, and no test may hold a signing identity.
 */
export function inspectPlatformSignature(file, platform) {
  if (platform === "darwin") {
    const result = spawnSync("codesign", ["--verify", "--strict", "--verbose=2", file], {
      encoding: "utf8",
    });
    if (result.error !== undefined) {
      throw new Error(`codesign could not be run: ${result.error.message}`);
    }
    const detail = `${result.stderr ?? ""}${result.stdout ?? ""}`.trim();
    return { verified: result.status === 0, detail };
  }
  // Authenticode. `Get-AuthenticodeSignature` answers `NotSigned`,
  // `HashMismatch`, `UnknownError` or `Valid`; only `Valid` is a signature that
  // both exists and verifies against the file's current bytes.
  const literal = file.replace(/'/g, "''");
  const result = runPowerShell(`(Get-AuthenticodeSignature -LiteralPath '${literal}').Status`);
  const detail = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  return { verified: detail.split(/\r?\n/)[0]?.trim() === "Valid", detail };
}

/**
 * The environment a PowerShell child gets: the parent's, minus `PSModulePath`.
 *
 * MEASURED on the windows-2025 release runner (2026-09-10): the packaging step
 * runs under pwsh 7, which exports a PSModulePath whose first roots are its
 * own. Windows PowerShell 5.1 spawned with that variable resolved
 * `Microsoft.PowerShell.Security` to the 7.x copy, could not load it, and the
 * gate died with "command was found in the module ... but the module could not
 * be loaded" over a helper Azure Trusted Signing had just signed. Every
 * PowerShell computes a coherent PSModulePath for itself when the variable is
 * absent, so the child never inherits one. Windows environment names are
 * case-insensitive, so the match is too.
 */
export function powerShellChildEnvironment(env) {
  const child = {};
  for (const [name, value] of Object.entries(env)) {
    if (name.toUpperCase() === "PSMODULEPATH") continue;
    child[name] = value;
  }
  return child;
}

/**
 * pwsh first because it is the shell the runner and the signing step already
 * use; Windows PowerShell is the fallback on a machine without it. Only a shell
 * that is absent moves on to the next one: any other launch failure is the
 * gate's failure and is reported as such.
 */
const POWERSHELL_CANDIDATES = ["pwsh", "powershell"];

function runPowerShell(command) {
  const args = ["-NoProfile", "-NonInteractive", "-Command", command];
  const env = powerShellChildEnvironment(process.env);
  for (const shell of POWERSHELL_CANDIDATES) {
    const result = spawnSync(shell, args, { encoding: "utf8", env });
    if (result.error === undefined) return result;
    if (result.error.code !== "ENOENT") {
      throw new Error(`${shell} Get-AuthenticodeSignature could not be run: ${result.error.message}`);
    }
  }
  throw new Error(
    `Get-AuthenticodeSignature could not be run: none of ${POWERSHELL_CANDIDATES.join(", ")} is on PATH`
  );
}

/**
 * THE POST-SIGNING GATE for the Lighter signer helper.
 *
 * `build/afterPack.mjs` proves the helper's PROVENANCE while it still can (see
 * that file for the per-platform order: on macOS and Linux the packaged bytes
 * are still the unsigned build output; on Windows they are already Authenticode
 * signed). It cannot prove the thing that
 * actually breaks in production: on macOS a nested Mach-O executable that
 * @electron/osx-sign never signed is refused by the hardened runtime and
 * rejected by notarization, and the helper is exactly such an executable (no
 * file extension, so the default nested-binary walker skips it - which is why
 * `mac.binaries` names it explicitly in both profiles). The equivalent on
 * Windows is a helper missing the Authenticode signature the installer carries.
 *
 * The rule is RELATIVE to the app itself, deliberately: if the packaged app is
 * signed, an unsigned helper beside it is a failure; if the app is unsigned (an
 * ordinary local `--dir` build with no identity), there is no signature to
 * expect and that is REPORTED as a note rather than silently skipped. Linux
 * packages carry no platform signature at all, which is also a note.
 *
 * BOTH signing platforms are asserted here, by the same three sentences: macOS
 * through `codesign --verify --strict`, Windows through
 * `Get-AuthenticodeSignature`. The release workflow runs this step after
 * electron-builder has signed, on the macOS job and on the Windows job alike.
 *
 * ON WINDOWS THERE IS A SECOND, EARLIER ASSERTION, and it is the important one:
 * the shipped helper is bound back to this build's own output through the
 * Authenticode content digest, BEFORE any signature is discussed and without
 * consulting a platform tool. "Signed by our certificate" is not "built by this
 * build" - a helper from an older release carries a signature that verifies
 * perfectly - so a gate that stopped at signature status could be satisfied by
 * a stale binary (Codex review, round 1, finding A1).
 *
 * `inspectSignature`, `host` and `builtDir` are the test seam and nothing else:
 * `inspectSignature` is the platform signature tool (defaulting to the real
 * one), `host` is the platform this process runs on, so a Linux test can
 * drive the Windows branch without a signing identity or a Windows runner, and
 * `builtDir` is where this build's helpers and their `SHA256SUMS` live.
 *
 * Returns `{ issues, notes }`.
 */
export function verifyPackagedLighterSignerSignature(
  payload,
  {
    inspectSignature = inspectPlatformSignature,
    host = process.platform,
    builtDir = builtLighterSignerDir(APP_ROOT),
  } = {}
) {
  const { target, resources } = payload;
  const issues = [];
  const notes = [];
  const signerDir = path.join(resources, PACKAGED_LIGHTER_SIGNER_SUBPATH);
  const helpers = lighterSignerTargetsForPlatform(target.platform).map((entry) =>
    path.join(signerDir, lighterSignerBinaryName(entry))
  );

  for (const helper of helpers) {
    if (!existsSync(helper)) {
      issues.push(`Lighter signer helper MISSING from the payload at ${helper}`);
    }
  }
  if (issues.length > 0) return { issues, notes };

  if (target.platform === "win32") {
    // PROVENANCE, BEFORE ANY QUESTION ABOUT SIGNATURES, and independent of the
    // host: the shipped helper must be the one this build produced, bound
    // through the Authenticode content digest that signing cannot change (see
    // `assertPackagedWindowsSignerBytes`). A signature check alone would accept
    // an OLD RELEASE's helper, signed by the same publisher - that gap is what
    // this block closes, and a Linux runner can prove it because no platform
    // tool is involved.
    issues.push(...bindWindowsHelpersToBuild(signerDir, target, builtDir));
    if (issues.length > 0) return { issues, notes };
  }

  if (target.platform === "linux") {
    notes.push("Linux packages carry no platform code signature; the helper is verified by digest only");
    return { issues, notes };
  }
  if (target.platform !== host) {
    notes.push(
      `the ${target.platform} helper signatures cannot be verified from a ${host} host; `
        + `this evidence comes from the ${target.platform} CI job and the owner's signed build`
    );
    return { issues, notes };
  }

  const appBinary = target.platform === "darwin"
    ? path.dirname(path.dirname(resources))
    : findWindowsAppExecutable(path.dirname(resources));
  if (appBinary === undefined) {
    notes.push("no packaged application executable found beside the resources directory; signatures not compared");
    return { issues, notes };
  }

  let app;
  try {
    app = inspectSignature(appBinary, target.platform);
  } catch (error) {
    issues.push(`the signing tool for ${target.platform} is unavailable: ${error.message}`);
    return { issues, notes };
  }
  if (!app.verified) {
    notes.push(
      `${path.basename(appBinary)} itself carries no valid signature (an unsigned local build), `
        + "so the helper signatures are not asserted for this payload"
    );
    return { issues, notes };
  }

  for (const helper of helpers) {
    let signature;
    try {
      signature = inspectSignature(helper, target.platform);
    } catch (error) {
      issues.push(`${path.basename(helper)}: ${error.message}`);
      continue;
    }
    if (!signature.verified) {
      issues.push(
        `${path.basename(helper)} is NOT signed (or its signature does not verify) inside a SIGNED app: `
          + `${signature.detail || "no detail reported"}.\n`
          + "      Add it to `mac.binaries` (macOS) or the Windows signing list in the "
          + "electron-builder profile: an unsigned nested executable is refused by the hardened "
          + "runtime and rejected by notarization, so the app would ship unable to sign a Lighter order."
      );
    }
  }
  return { issues, notes };
}

/**
 * Every shipped Windows helper bound back to this build's output, as a list of
 * issues (empty when all of them are).
 *
 * `assertPackagedWindowsSignerBytes` is the rule and `build/afterPack.mjs` asks
 * it the same question during packaging; this is the POST-BUILD reading of it,
 * over the payload as shipped. Collecting rather than throwing is this file's
 * convention: one run reports every helper, not the first.
 */
function bindWindowsHelpersToBuild(signerDir, target, builtDir) {
  const issues = [];
  let digests;
  try {
    digests = readLighterSignerDigests(builtDir);
  } catch (error) {
    return [
      `the Windows helpers cannot be bound to a build: ${error.message}\n`
        + "      This gate compares the shipped helper against the build output it came from, so "
        + "it must run in the workspace that produced the package.",
    ];
  }
  for (const entry of lighterSignerTargetsForPlatform(target.platform)) {
    const helper = path.join(signerDir, lighterSignerBinaryName(entry));
    try {
      assertPackagedWindowsSignerBytes(helper, entry, digests, builtDir);
    } catch (error) {
      issues.push(error.message);
    }
  }
  return issues;
}

/**
 * THE POST-SIGNING GATE for the native runtime trees.
 *
 * `build/afterPack.mjs` proves, before codesign, that the packaged `postgres/`
 * and `llama/` trees are exactly the lock-pinned files. What it cannot see is
 * what breaks after signing: on macOS a nested Mach-O that @electron/osx-sign
 * did not sign (or signed so that it no longer verifies) is refused by the
 * hardened runtime - and with library validation on, so is every dylib and
 * ggml backend Postgres and llama-server load - and notarization rejects the
 * bundle. On Windows the equivalent is a `.exe` or `.dll` without a valid
 * Authenticode signature.
 *
 * So, over the payload as shipped:
 *
 *   1. the trees are still exactly the pinned set, every executable of the
 *      right machine, bytes as the platform allows after signing (Linux: every
 *      sha256; macOS: every non-Mach-O sha256, since codesign rewrites only
 *      Mach-O files; Windows: every rewritten PE bound to the fetched file by
 *      its Authenticode content digest, every other file by sha256);
 *   2. in an app that is itself signed, EVERY Mach-O or PE under `postgres/` and
 *      `llama/` carries a signature that verifies. The rule is relative to the
 *      app, as for the Lighter signer: an unsigned local `--dir` build reports a
 *      note rather than failing, and Linux packages carry no signature at all.
 *
 * `inspectSignature`, `host` and `appRoot` are the test seam. Returns
 * `{ issues, notes }`.
 */
export function verifyPackagedNativeRuntimeSignatures(
  payload,
  { inspectSignature = inspectPlatformSignature, host = process.platform, appRoot = APP_ROOT } = {}
) {
  const { target: packagedTarget, resources } = payload;
  const issues = [];
  const notes = [];

  let target;
  let listing;
  try {
    target = nativeRuntimeTargetFor(packagedTarget.platform, packagedTarget.arch);
    listing = readFetchedListing(appRoot, target, readNativeRuntimeLock(appRoot));
  } catch (error) {
    issues.push(
      `the native runtime cannot be checked: ${error.message}\n`
        + "      This gate compares the shipped trees against the lock-pinned listing the fetch wrote, so it "
        + "must run in the workspace that produced the package."
    );
    return { issues, notes };
  }

  const signed = target.platform === "darwin" ? "codesign" : target.platform === "win32" ? "authenticode" : false;
  const sourceDirs = Object.fromEntries(
    NATIVE_RUNTIME_COMPONENTS.map((component) => [component, path.join(fetchedNativeRuntimeDir(appRoot, target), component)])
  );
  const { issues: treeIssues, files } = evaluateNativeRuntimeTree(packagedNativeRuntimeDirs(resources), target, listing, {
    signed,
    sourceDirs,
  });
  issues.push(...treeIssues.map((issue) => `native runtime ${target.name}: ${issue}`));
  if (issues.length > 0) return { issues, notes };

  const executables = files.filter((file) => file.format !== undefined);
  if (target.platform === "linux") {
    notes.push(`Linux packages carry no code signature; ${files.length} runtime files verified by sha256 against the lock`);
    return { issues, notes };
  }
  if (target.platform !== host) {
    notes.push(
      `the ${target.platform} runtime signatures cannot be verified from a ${host} host; `
        + `this evidence comes from the ${target.platform} CI job`
    );
    return { issues, notes };
  }
  const appBinary = target.platform === "darwin"
    ? path.dirname(path.dirname(resources))
    : findWindowsAppExecutable(path.dirname(resources));
  if (appBinary === undefined) {
    notes.push("no packaged application executable found beside the resources directory; runtime signatures not compared");
    return { issues, notes };
  }
  let app;
  try {
    app = inspectSignature(appBinary, target.platform);
  } catch (error) {
    issues.push(`the signing tool for ${target.platform} is unavailable: ${error.message}`);
    return { issues, notes };
  }
  if (!app.verified) {
    notes.push(
      `${path.basename(appBinary)} itself carries no valid signature (an unsigned local build), `
        + `so the ${executables.length} runtime executables' signatures are not asserted`
    );
    return { issues, notes };
  }
  for (const file of executables) {
    let signature;
    try {
      signature = inspectSignature(file.file, target.platform);
    } catch (error) {
      issues.push(`${file.path}: ${error.message}`);
      continue;
    }
    // Windows signs only `.exe` files (no win.signExts, as before the runtime):
    // a DLL is either Microsoft's own signed redistributable (Valid) or one
    // of ours left unsigned (NotSigned), whose bytes the tree check above
    // already bound to the lock. Anything else (HashMismatch, a broken
    // signature) means the bytes changed after signing.
    const unsignedLockBoundDll =
      target.platform === "win32" && file.path.toLowerCase().endsWith(".dll")
      && /^NotSigned\b/.test(signature.detail ?? "");
    if (!signature.verified && !unsignedLockBoundDll) {
      issues.push(
        `${file.path} is NOT validly signed inside a SIGNED app: ${signature.detail || "no detail reported"}.\n`
          + "      An unsigned nested executable or library is refused by the hardened runtime (macOS, with "
          + "library validation) and rejected by notarization; on Windows it has no Authenticode signature."
      );
    }
  }
  if (issues.length === 0) {
    notes.push(
      target.platform === "win32"
        ? `${executables.length} runtime executables and libraries verified: every .exe validly signed, every .dll Microsoft-signed or unsigned and bound to the lock`
        : `${executables.length} runtime executables and libraries carry valid ${target.platform} signatures`,
    );
  }
  return { issues, notes };
}

/** The packaged Windows application executable beside `resources/`. */
function findWindowsAppExecutable(appOutDir) {
  if (!existsSync(appOutDir)) return undefined;
  const executables = readdirSync(appOutDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".exe"))
    .map((entry) => path.join(appOutDir, entry.name));
  return executables.length === 1 ? executables[0] : undefined;
}

/**
 * The contract over ONE packaged app, addressed by the target it was packaged
 * for rather than by directory name.
 *
 * `appOutDir` is electron-builder's per-arch output directory (the afterPack
 * context field of the same name); `platform` is `electronPlatformName`
 * (darwin/win32/linux) and `arch` its resolved name (x64/arm64). Returns the
 * same three channels the CLI prints: `issues` are failures, `degraded` are the
 * named, tolerated losses of an optional capability, `undecided` are native
 * artifacts from modules still owed a candidate decision. `label` identifies
 * the app in a message.
 */
export function checkPayload(appOutDir, platform, arch) {
  const target = { platform, arch };
  const label = `${path.basename(appOutDir)} (${platform}/${arch})`;
  if (GOOS_BY_ELECTRON_PLATFORM[platform] === undefined || GO_ARCH_BY_ELECTRON_ARCH[arch] === undefined) {
    // Refused by NAME rather than checked against undefined expectations: an
    // arch this contract has never reviewed (a mac `universal` merge, say) must
    // not pass by comparing two undefineds.
    return {
      label,
      issues: [`no native payload contract for ${platform}/${arch}; this target has never been reviewed`],
      undecided: [],
      degraded: [],
    };
  }
  const payload = resolvePayloadForTarget(appOutDir, target);
  if (payload === undefined) {
    return { label, issues: [`no packaged app at ${appOutDir}`], undecided: [], degraded: [] };
  }
  return { label, ...inspectPayload(payload) };
}

function main() {
  const root = path.resolve(process.cwd());
  const explicit = process.argv.indexOf("--payload");
  let payloads;
  if (explicit !== -1) {
    const dir = process.argv[explicit + 1];
    if (dir === undefined) {
      console.error("--payload needs a directory (e.g. dist-electron/linux-unpacked)");
      process.exit(1);
    }
    const payload = resolvePayload(path.resolve(root, dir));
    if (payload === undefined) {
      console.error(
        `${dir} is not a recognised electron-builder --dir output. Known names: `
          + `${Object.keys(PAYLOAD_DIR_TARGETS).join(", ")}`
      );
      process.exit(1);
    }
    payloads = [payload];
  } else {
    payloads = discoverPayloads(root);
  }

  if (payloads.length === 0) {
    console.error(
      `${RED}No packaged app found under dist-electron/.${RESET}\n`
        + "  This gate asserts the REAL packaged payload, so it fails rather than passing\n"
        + "  vacuously. Run `pnpm --dir vex-app package` (electron-builder --dir) first."
    );
    process.exit(1);
  }

  let failed = 0;
  for (const payload of payloads) {
    const { issues, undecided, degraded } = inspectPayload(payload);
    // Post-signing, and CLI-only: `build/afterPack.mjs` runs BEFORE codesign,
    // where no helper signature exists yet.
    const signatures = verifyPackagedLighterSignerSignature(payload);
    issues.push(...signatures.issues);
    const runtime = verifyPackagedNativeRuntimeSignatures(payload);
    issues.push(...runtime.issues);
    const label = `${payload.label} (${payload.target.platform}/${payload.target.arch})`;
    for (const note of signatures.notes) {
      console.log(`${YELLOW}!${RESET} ${label}: Lighter signer signature check - ${note}`);
    }
    for (const note of runtime.notes) {
      console.log(`${YELLOW}!${RESET} ${label}: native runtime check - ${note}`);
    }
    if (degraded.length > 0) {
      // An accepted, documented capability loss. Printed by name every run so
      // "this target ships no native ws accelerator" is a fact someone chose to
      // live with, not one nobody noticed.
      console.log(`${YELLOW}!${RESET} ${label}: ${degraded.length} optional native module(s) DEGRADED to a JS fallback:`);
      for (const entry of degraded) console.log(`    ${entry}`);
    }
    if (undecided.length > 0) {
      // Printed every run, by name. An owed decision that nobody sees is the
      // same as no decision at all.
      console.log(
        `${YELLOW}!${RESET} ${label}: ${undecided.length} native artifact(s) from modules with NO `
          + "candidate decision yet (UNDECIDED_NATIVE_MODULES in native-payload-contract.mjs):"
      );
      for (const entry of undecided) console.log(`    ${entry}`);
    }
    if (issues.length === 0) {
      console.log(
        `${GREEN}✓${RESET} ${label} - one native candidate per module, all reviewed; `
          + "Lighter signer helper and native runtime present and consistent with the app's signing state"
      );
    } else {
      failed += 1;
      console.log(`${RED}✗${RESET} ${label}`);
      for (const issue of issues) console.log(`    ${issue}`);
    }
  }

  if (failed > 0) {
    console.log(`\n${RED}${failed} packaged payload(s) FAILED the native candidate contract.${RESET}\n`);
    process.exit(1);
  }
  console.log(`\n${GREEN}All packaged payloads passed the native candidate contract.${RESET}\n`);
}

// CLI only when RUN as a script. build/afterPack.mjs imports `checkPayload`
// from this module, and a bare top-level CLI would run the dist-electron scan
// (and its `process.exit(1)` when nothing is packaged yet) on import.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
