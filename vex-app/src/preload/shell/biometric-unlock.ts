import { CH } from "../../shared/ipc/channels.js";
import {
  biometricDisableInputSchema,
  biometricEmbeddedCancelInputSchema,
  biometricEmbeddedMoveInputSchema,
  biometricEmbeddedUnlockInputSchema,
  biometricEnableInputSchema,
  biometricStatusInputSchema,
  biometricUnlockInputSchema,
} from "../../shared/schemas/biometric-unlock.js";
import type { BiometricUnlockBridge } from "../../shared/types/bridge/shell/biometric-unlock.js";
import { invokeWithSchema } from "../_dispatch.js";

export const biometricUnlock = {
  status() {
    return invokeWithSchema(CH.biometric.status, {}, biometricStatusInputSchema);
  },
  enable(input) {
    return invokeWithSchema(CH.biometric.enable, input, biometricEnableInputSchema);
  },
  disable() {
    return invokeWithSchema(CH.biometric.disable, {}, biometricDisableInputSchema);
  },
  unlock() {
    return invokeWithSchema(CH.biometric.unlock, {}, biometricUnlockInputSchema);
  },
  unlockEmbedded(input) {
    return invokeWithSchema(CH.biometric.unlockEmbedded, input, biometricEmbeddedUnlockInputSchema);
  },
  moveEmbedded(input) {
    return invokeWithSchema(CH.biometric.moveEmbedded, input, biometricEmbeddedMoveInputSchema);
  },
  cancelEmbedded(input = {}) {
    return invokeWithSchema(CH.biometric.cancelEmbedded, input, biometricEmbeddedCancelInputSchema);
  },
} satisfies BiometricUnlockBridge;
