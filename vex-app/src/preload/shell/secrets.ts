import { CH, EV } from "../../shared/ipc/channels.js";
import {
  secretsLockInputSchema,
  secretsUnlockInputSchema,
  resetToFreshVaultInputSchema,
  secretsChangePasswordInputSchema,
} from "../../shared/schemas/secrets.js";
import type {
  SecretsChangePasswordInput,
  SecretsUnlockInput,
} from "../../shared/schemas/secrets.js";
import type { SecretsBridge } from "../../shared/types/bridge/shell/secrets.js";
import { invokeWithSchema, subscribe } from "../_dispatch.js";

export const secrets = {
  status() {
    return invokeWithSchema(CH.secrets.status, {});
  },
  unlock(input: SecretsUnlockInput) {
    return invokeWithSchema(CH.secrets.unlock, input, secretsUnlockInputSchema);
  },
  onLockRequested(callback) {
    return subscribe(EV.secrets.lockRequested, secretsLockInputSchema, () => callback());
  },
  lock() {
    return invokeWithSchema(CH.secrets.lock, {}, secretsLockInputSchema);
  },
  resetToFreshVault(input) {
    return invokeWithSchema(
      CH.secrets.resetToFreshVault,
      input,
      resetToFreshVaultInputSchema,
    );
  },
  changePassword(input: SecretsChangePasswordInput) {
    return invokeWithSchema(
      CH.secrets.changePassword,
      input,
      secretsChangePasswordInputSchema,
    );
  },
} satisfies SecretsBridge;
