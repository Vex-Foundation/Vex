/**
 * IPC for the vault recovery code (`main/secrets/recovery`).
 *
 * Four requests. Nothing secret comes back but the new code, once, from
 * `create`; the password a code opens never leaves main. Logs carry outcomes,
 * result codes and correlation ids only.
 *
 *   status          whether a code is set up (or lapsed)
 *   create          the typed master password in, the new code out, once
 *   recover         the typed code in, from the lock screen; the vault opens
 *                   HELD (nothing signs) until a new password is chosen
 *   setNewPassword  the new master password, only while held
 *
 * THE HOLD AND THE WINDOW. The renderer shows the new-password screen while
 * the session is held. If that window reloads or its renderer goes away
 * before a new password is set, nothing is left to ask for one, so the
 * session locks: the next way in is the code again (or the password).
 */

import type { WebContents } from "electron";
import { CH } from "@shared/ipc/channels.js";
import { ok, type Result } from "@shared/ipc/result.js";
import {
  vaultRecoveryCreateInputSchema,
  vaultRecoveryCreateResultSchema,
  vaultRecoveryRecoverInputSchema,
  vaultRecoveryRecoverResultSchema,
  vaultRecoverySetNewPasswordInputSchema,
  vaultRecoverySetNewPasswordResultSchema,
  vaultRecoveryStatusInputSchema,
  vaultRecoveryStatusSchema,
  type VaultRecoveryCreateResult,
  type VaultRecoveryRecoverResult,
  type VaultRecoverySetNewPasswordResult,
  type VaultRecoveryStatus,
} from "@shared/schemas/vault-recovery.js";
import {
  createVaultRecoveryCode,
  getVaultRecoveryStatus,
  recoverVaultWithCode,
} from "../secrets/recovery/index.js";
import { changeMasterPasswordAfterRecovery } from "../secrets/password-change.js";
import { noteTypedPasswordUnlock } from "../secrets/biometric/index.js";
import { isRecoveryHoldActive, lockSecretSession } from "../secrets/session.js";
import { log } from "../logger/index.js";
import { registerHandler } from "./register-handler.js";

let unwatchHeldWindow: (() => void) | null = null;

/** Lock a held session if the window that must ask for the new password goes away. */
function watchHeldWindow(sender: WebContents): void {
  unwatchHeldWindow?.();
  const abandon = (why: string): void => {
    unwatch();
    if (!isRecoveryHoldActive()) return;
    log.warn(`[ipc:vex:vaultRecovery] the held window ${why}; locking`);
    void lockSecretSession();
  };
  const onNavigate = (details: { readonly isMainFrame: boolean; readonly isSameDocument: boolean }): void => {
    if (details.isMainFrame && !details.isSameDocument) abandon("navigated");
  };
  const onGone = (): void => abandon("renderer is gone");
  const onDestroyed = (): void => abandon("closed");
  sender.on("did-start-navigation", onNavigate);
  sender.on("render-process-gone", onGone);
  sender.on("destroyed", onDestroyed);
  function unwatch(): void {
    if (unwatchHeldWindow === unwatch) unwatchHeldWindow = null;
    if (sender.isDestroyed()) return;
    sender.off("did-start-navigation", onNavigate);
    sender.off("render-process-gone", onGone);
    sender.off("destroyed", onDestroyed);
  }
  unwatchHeldWindow = unwatch;
}

export function __resetVaultRecoveryIpcForTests(): void {
  unwatchHeldWindow = null;
}

export function registerVaultRecoveryHandlers(): Array<() => void> {
  return [
    registerHandler({
      channel: CH.vaultRecovery.status,
      domain: "wallet",
      inputSchema: vaultRecoveryStatusInputSchema,
      outputSchema: vaultRecoveryStatusSchema,
      handle: async (): Promise<Result<VaultRecoveryStatus>> => ok(await getVaultRecoveryStatus()),
    }),
    registerHandler({
      channel: CH.vaultRecovery.create,
      domain: "wallet",
      inputSchema: vaultRecoveryCreateInputSchema,
      outputSchema: vaultRecoveryCreateResultSchema,
      handle: async (input, ctx): Promise<Result<VaultRecoveryCreateResult>> => {
        const result = await createVaultRecoveryCode(input.password);
        log.info(
          `[ipc:vex:vaultRecovery:create] ${result.ok ? "ok=true" : `code=${result.error.code}`} correlationId=${ctx.requestId}`,
        );
        return result;
      },
    }),
    registerHandler({
      channel: CH.vaultRecovery.recover,
      domain: "wallet",
      inputSchema: vaultRecoveryRecoverInputSchema,
      outputSchema: vaultRecoveryRecoverResultSchema,
      handle: async (input, ctx): Promise<Result<VaultRecoveryRecoverResult>> => {
        const result = await recoverVaultWithCode(input.code);
        log.info(
          `[ipc:vex:vaultRecovery:recover] ${result.ok ? "ok=true held=true" : `code=${result.error.code}`} correlationId=${ctx.requestId}`,
        );
        // No `noteTypedPasswordUnlock` here: nobody typed the password, so
        // Touch ID's once-per-launch rule is not met by a recovery.
        if (result.ok) watchHeldWindow(ctx.event.sender);
        return result;
      },
    }),
    registerHandler({
      channel: CH.vaultRecovery.setNewPassword,
      domain: "wallet",
      inputSchema: vaultRecoverySetNewPasswordInputSchema,
      outputSchema: vaultRecoverySetNewPasswordResultSchema,
      // Order, gates and the hold: `secrets/password-change.ts`, the recovered change.
      handle: async (input, ctx): Promise<Result<VaultRecoverySetNewPasswordResult>> => {
        const result = await changeMasterPasswordAfterRecovery(input.newPassword, ctx.requestId);
        if (result.ok) {
          unwatchHeldWindow?.();
          // The person just typed the new password: Touch ID's restart policy
          // is met, and the next lock can be opened with a touch. Never throws.
          void noteTypedPasswordUnlock(input.newPassword);
        }
        log.info(
          `[ipc:vex:vaultRecovery:setNewPassword] ${result.ok ? "ok=true" : `code=${result.error.code}`} correlationId=${ctx.requestId}`,
        );
        return result;
      },
    }),
  ];
}
