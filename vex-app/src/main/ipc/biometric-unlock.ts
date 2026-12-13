/**
 * IPC for Unlock with Touch ID / Windows Hello (`main/secrets/biometric`).
 *
 * Four requests, none of which returns a secret: the status (words), turning
 * it on (the typed vault password goes in, an outcome comes out), turning it
 * off, and the unlock itself (an outcome). Logs carry outcomes and correlation
 * ids only.
 */

import { CH } from "@shared/ipc/channels.js";
import { ok, type Result } from "@shared/ipc/result.js";
import {
  biometricDisableInputSchema,
  biometricDisableResultSchema,
  biometricEnableInputSchema,
  biometricEnableResultSchema,
  biometricStatusInputSchema,
  biometricUnlockInputSchema,
  biometricUnlockResultSchema,
  biometricUnlockStatusSchema,
  type BiometricDisableResult,
  type BiometricEnableResult,
  type BiometricUnlockResult,
  type BiometricUnlockStatus,
} from "@shared/schemas/biometric-unlock.js";
import {
  disableBiometricUnlock,
  enableBiometricUnlock,
  getBiometricUnlockStatus,
  unlockWithBiometrics,
} from "../secrets/biometric/index.js";
import { log } from "../logger/index.js";
import { registerHandler } from "./register-handler.js";

export function registerBiometricUnlockHandlers(): Array<() => void> {
  return [
    registerHandler({
      channel: CH.biometric.status,
      domain: "wallet",
      inputSchema: biometricStatusInputSchema,
      outputSchema: biometricUnlockStatusSchema,
      handle: async (): Promise<Result<BiometricUnlockStatus>> => ok(await getBiometricUnlockStatus()),
    }),
    registerHandler({
      channel: CH.biometric.enable,
      domain: "wallet",
      inputSchema: biometricEnableInputSchema,
      outputSchema: biometricEnableResultSchema,
      handle: async (input, ctx): Promise<Result<BiometricEnableResult>> => {
        const result = await enableBiometricUnlock(input.password);
        log.info(
          `[ipc:vex:biometric:enable] ${result.ok ? `outcome=${result.data.outcome}` : `code=${result.error.code}`} correlationId=${ctx.requestId}`,
        );
        return result;
      },
    }),
    registerHandler({
      channel: CH.biometric.disable,
      domain: "wallet",
      inputSchema: biometricDisableInputSchema,
      outputSchema: biometricDisableResultSchema,
      handle: async (_input, ctx): Promise<Result<BiometricDisableResult>> => {
        const status = await disableBiometricUnlock();
        log.info(`[ipc:vex:biometric:disable] ok=true correlationId=${ctx.requestId}`);
        return ok({ status });
      },
    }),
    registerHandler({
      channel: CH.biometric.unlock,
      domain: "wallet",
      inputSchema: biometricUnlockInputSchema,
      outputSchema: biometricUnlockResultSchema,
      handle: async (_input, ctx): Promise<Result<BiometricUnlockResult>> => {
        const result = await unlockWithBiometrics();
        log.info(
          `[ipc:vex:biometric:unlock] ${result.ok ? `outcome=${result.data.outcome} state=${result.data.status.state}` : `code=${result.error.code}`} correlationId=${ctx.requestId}`,
        );
        return result;
      },
    }),
  ];
}
