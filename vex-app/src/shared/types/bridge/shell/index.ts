/**
 * `VexShellBridge` — vex-app desktop integration surface.
 *
 * Aggregates the shell-side domain bridges: native shell concerns
 * (system and the local runtime, secret vault, onboarding, settings, telemetry,
 * support, sudo wallet export) that belong to the Electron host
 * lifecycle rather than the agent runtime.
 *
 * Re-exports each domain interface explicitly (no `export *`) so the
 * surface stays searchable and a stray declaration in a child module
 * cannot grow the public type by accident.
 */

import type { CapabilitiesBridge } from "./capabilities.js";
import type { DatabaseBridge } from "./database.js";
import type { FilesBridge } from "./files.js";
import type { MarketBridge } from "./market.js";
import type { LighterTradingBridge } from "./lighter-trading.js";
import type { OnboardingBridge } from "./onboarding.js";
import type { SearchBridge } from "./search.js";
import type { SecretsBridge } from "./secrets.js";
import type { BiometricUnlockBridge } from "./biometric-unlock.js";
import type { VaultRecoveryBridge } from "./vault-recovery.js";
import type { SettingsBridge } from "./settings.js";
import type { ShellBackdropBridge } from "./shell-backdrop.js";
import type { PicturesBridge } from "./pictures.js";
import type { StudioBridge } from "./studio.js";
import type { SupportBridge } from "./support.js";
import type { SystemBridge } from "./system.js";
import type { TerminalBridge } from "./terminal.js";
import type { TerminalInputBridge } from "./terminal-input.js";
import type { TerminalLinksBridge } from "./terminal-links.js";
import type { TelemetryBridge } from "./telemetry.js";
import type { UpdaterBridge } from "./updater.js";
import type { WalletBridge } from "./wallet.js";
import type { VexCloudBridge } from "./vex-cloud.js";
import type { CloudLinkBridge } from "./cloud-link.js";
import type { CloudSendBridge } from "./cloud-send.js";

export type { CapabilitiesBridge } from "./capabilities.js";
export type { DatabaseBridge } from "./database.js";
export type { FilesBridge } from "./files.js";
export type { MarketBridge } from "./market.js";
export type { LighterTradingBridge } from "./lighter-trading.js";
export type { OnboardingBridge } from "./onboarding.js";
export type { SearchBridge } from "./search.js";
export type { SecretsBridge } from "./secrets.js";
export type { BiometricUnlockBridge } from "./biometric-unlock.js";
export type { VaultRecoveryBridge } from "./vault-recovery.js";
export type { SettingsBridge } from "./settings.js";
export type { ShellBackdropBridge } from "./shell-backdrop.js";
export type { PicturesBridge } from "./pictures.js";
export type { StudioBridge } from "./studio.js";
export type { SupportBridge } from "./support.js";
export type { SystemBridge } from "./system.js";
export type { TerminalBridge } from "./terminal.js";
export type { TerminalInputBridge } from "./terminal-input.js";
export type { TerminalLinksBridge } from "./terminal-links.js";
export type { TelemetryBridge } from "./telemetry.js";
export type { UpdaterBridge } from "./updater.js";
export type { WalletBridge } from "./wallet.js";
export type { VexCloudBridge } from "./vex-cloud.js";
export type { CloudLinkBridge } from "./cloud-link.js";
export type { CloudSendBridge } from "./cloud-send.js";

export interface VexShellBridge {
  readonly capabilities: CapabilitiesBridge;
  readonly system: SystemBridge;
  readonly database: DatabaseBridge;
  readonly secrets: SecretsBridge;
  /** Unlock with Touch ID / Windows Hello. */
  readonly biometricUnlock: BiometricUnlockBridge;
  /** The vault recovery code. */
  readonly vaultRecovery: VaultRecoveryBridge;
  readonly wallet: WalletBridge;
  readonly onboarding: OnboardingBridge;
  readonly settings: SettingsBridge;
  readonly shellBackdrop: ShellBackdropBridge;
  /** Save a picture the renderer drew through the native save dialog. */
  readonly pictures: PicturesBridge;
  readonly telemetry: TelemetryBridge;
  readonly support: SupportBridge;
  readonly updater: UpdaterBridge;
  readonly market: MarketBridge;
  readonly lighterTrading: LighterTradingBridge;
  readonly studio: StudioBridge;
  readonly terminal: TerminalBridge;
  readonly terminalLinks: TerminalLinksBridge;
  readonly terminalInput: TerminalInputBridge;
  readonly files: FilesBridge;
  readonly search: SearchBridge;
  /** Vex Cloud sign-in and account (the inference provider paid in VEX). */
  readonly vexCloud: VexCloudBridge;
  /** This computer's link to a VEX Cloud account. */
  readonly cloudLink: CloudLinkBridge;
  /** Sending picked items to that account. */
  readonly cloudSend: CloudSendBridge;
}
