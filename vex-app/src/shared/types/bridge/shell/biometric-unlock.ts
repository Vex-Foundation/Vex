import type { Result } from "../../../ipc/result.js";
import type {
  BiometricDisableResult,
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
}
