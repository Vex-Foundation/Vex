import type { Result } from "../../../ipc/result.js";
import type {
  BiometricDisableResult,
  BiometricEmbeddedAck,
  BiometricEmbeddedMoveInput,
  BiometricEmbeddedUnlockInput,
  BiometricEmbeddedUnlockResult,
  BiometricEnableInput,
  BiometricEnableResult,
  BiometricUnlockResult,
  BiometricUnlockStatus,
} from "../../../schemas/biometric-unlock.js";

/** Unlock with Touch ID / Windows Hello. Nothing secret ever comes back. */
export interface BiometricUnlockBridge {
  readonly status: () => Promise<Result<BiometricUnlockStatus>>;
  readonly enable: (input: BiometricEnableInput) => Promise<Result<BiometricEnableResult>>;
  readonly disable: () => Promise<Result<BiometricDisableResult>>;
  readonly unlock: () => Promise<Result<BiometricUnlockResult>>;
  /** macOS: the silent touch, the system's glyph over `rect` and no sheet. */
  readonly unlockEmbedded: (input: BiometricEmbeddedUnlockInput) => Promise<Result<BiometricEmbeddedUnlockResult>>;
  readonly moveEmbedded: (input: BiometricEmbeddedMoveInput) => Promise<Result<BiometricEmbeddedAck>>;
  readonly cancelEmbedded: () => Promise<Result<BiometricEmbeddedAck>>;
}
