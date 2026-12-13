import { CH } from "../../shared/ipc/channels.js";
import {
  vaultRecoveryCreateInputSchema,
  vaultRecoveryRecoverInputSchema,
  vaultRecoverySetNewPasswordInputSchema,
  vaultRecoveryStatusInputSchema,
} from "../../shared/schemas/vault-recovery.js";
import type { VaultRecoveryBridge } from "../../shared/types/bridge/shell/vault-recovery.js";
import { invokeWithSchema } from "../_dispatch.js";

export const vaultRecovery = {
  status() {
    return invokeWithSchema(CH.vaultRecovery.status, {}, vaultRecoveryStatusInputSchema);
  },
  create(input) {
    return invokeWithSchema(CH.vaultRecovery.create, input, vaultRecoveryCreateInputSchema);
  },
  recover(input) {
    return invokeWithSchema(CH.vaultRecovery.recover, input, vaultRecoveryRecoverInputSchema);
  },
  setNewPassword(input) {
    return invokeWithSchema(CH.vaultRecovery.setNewPassword, input, vaultRecoverySetNewPasswordInputSchema);
  },
} satisfies VaultRecoveryBridge;
