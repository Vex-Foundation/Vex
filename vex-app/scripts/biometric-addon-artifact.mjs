/**
 * The Touch ID / Windows Hello addon (`native/biometric`): where it is built,
 * staged and packaged, and which targets carry it.
 *
 * ONE place for these names. The build script writes the staged file, the
 * electron-builder profiles copy `resources/biometric-${arch}` to
 * `<resources>/biometric`, the payload gate asserts the packaged file, and
 * main loads it from the same subpath (`src/main/secrets/biometric/native.ts`
 * repeats the two strings; its test pins them to these).
 *
 * Linux is not offered: no target there builds or ships the addon, and the
 * payload gate fails a Linux package that carries one.
 */

import path from "node:path";

/** The file node-gyp produces and the package ships. */
export const BIOMETRIC_ADDON_FILE = "vex_biometric.node";

/** The packaged location, relative to the app's resources directory. */
export const PACKAGED_BIOMETRIC_SUBPATH = "biometric";

/** Platforms (Electron's spelling) that build and ship the addon. */
export const BIOMETRIC_PLATFORMS = Object.freeze(["darwin", "win32"]);

/** The arches each shipping platform packages in one electron-builder run. */
export const BIOMETRIC_ARCHES = Object.freeze({
  darwin: Object.freeze(["x64", "arm64"]),
  win32: Object.freeze(["x64", "arm64"]),
});

export function biometricAddonShipsOn(platform) {
  return BIOMETRIC_PLATFORMS.includes(platform);
}

/** `vex-app/resources/biometric-<arch>`, which `extraResources` copies. */
export function stagedBiometricDir(appRoot, arch) {
  return path.join(appRoot, "resources", `biometric-${arch}`);
}

/** The staged addon for one arch. */
export function stagedBiometricAddon(appRoot, arch) {
  return path.join(stagedBiometricDir(appRoot, arch), BIOMETRIC_ADDON_FILE);
}
