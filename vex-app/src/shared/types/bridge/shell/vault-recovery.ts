import type { Result } from "../../../ipc/result.js";
import type {
  VaultRecoveryCreateInput,
  VaultRecoveryCreateResult,
  VaultRecoveryRecoverInput,
  VaultRecoveryRecoverResult,
  VaultRecoverySetNewPasswordInput,
  VaultRecoverySetNewPasswordResult,
  VaultRecoveryStatus,
} from "../../../schemas/vault-recovery.js";

/**
 * The vault recovery code. The new code comes back once, from `create`; the
 * password a code opens never comes back at all.
 */
export interface VaultRecoveryBridge {
  readonly status: () => Promise<Result<VaultRecoveryStatus>>;
  readonly create: (input: VaultRecoveryCreateInput) => Promise<Result<VaultRecoveryCreateResult>>;
  readonly recover: (input: VaultRecoveryRecoverInput) => Promise<Result<VaultRecoveryRecoverResult>>;
  readonly setNewPassword: (
    input: VaultRecoverySetNewPasswordInput,
  ) => Promise<Result<VaultRecoverySetNewPasswordResult>>;
}
