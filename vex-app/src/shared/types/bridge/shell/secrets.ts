import type { Result } from "../../../ipc/result.js";
import type {
  SecretsLockResult,
  SecretsStatus,
  SecretsUnlockInput,
  SecretsUnlockResult,
  ResetToFreshVaultInput,
  ResetToFreshVaultResult,
  SecretsChangePasswordInput,
  SecretsChangePasswordResult,
} from "../../../schemas/secrets.js";

export interface SecretsBridge {
  /** Empty, validated native menu request; the renderer uses the normal lock IPC. */
  readonly onLockRequested: (callback: () => void) => () => void;
  readonly status: () => Promise<Result<SecretsStatus>>;
  readonly unlock: (
    input: SecretsUnlockInput
  ) => Promise<Result<SecretsUnlockResult>>;
  readonly lock: () => Promise<Result<SecretsLockResult>>;
  readonly resetToFreshVault: (
    input: ResetToFreshVaultInput,
  ) => Promise<Result<ResetToFreshVaultResult>>;
  /** Settings > Vault: re-seal the vault and every wallet keystore under a new password. */
  readonly changePassword: (
    input: SecretsChangePasswordInput,
  ) => Promise<Result<SecretsChangePasswordResult>>;
}
