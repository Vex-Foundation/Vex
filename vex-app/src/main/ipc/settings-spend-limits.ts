/**
 * `vex.settings.*` handlers for the spending limits of Full access
 * (`vex-app/docs/SPEND_LIMITS.md`): read them, change the two limits, and
 * turn Pause all on or off.
 *
 * THIN ON PURPOSE. Each handler validates at the boundary, makes sure the
 * engine database is reachable, and hands the change to
 * `spend-limits/service.ts`, which owns the order (values, revision, widening,
 * re-auth, compare-and-set write, audit). The engine modules load on first
 * use, never at registration.
 *
 * Re-auth with a touch: with the dialog's fingerprint cell (`reauth.place`)
 * the touch is silent in the sender's own window (`withEmbeddedTouch`, the
 * lock screen's window half: the zoom, a closed window, a reload or a crashed
 * renderer); without one, the system's sheet.
 *
 * Start-up gate: `updateSpendLimits` is gated (it can widen what Vex may spend,
 * like the Vex Inference auto top-up rule); `setSpendPause` is exempt because
 * Pause on is a brake, and the service refuses Pause OFF itself while the gate
 * is closed.
 */

import type { WebContents } from "electron";
import { CH } from "@shared/ipc/channels.js";
import { err, type Result, type VexError } from "@shared/ipc/result.js";
import type { BiometricEmbeddedRect } from "@shared/schemas/biometric-unlock.js";
import {
  getSpendLimitsInputSchema,
  setSpendPauseInputSchema,
  spendLimitsViewSchema,
  updateSpendLimitsInputSchema,
  type SpendLimitsView,
} from "@shared/schemas/spend-limits.js";
import { LocalSecretVaultError, verifySecretVaultPassword } from "@vex-lib/local-secret-vault.js";
import { recordAuditAfterCommit } from "../audit-log/record-after-commit.js";
import { ensureEngineDbUrl } from "../database/engine-db-readiness.js";
import { executionGateRefusal, isExecutionGateOpen } from "../lifecycle/execution-gate.js";
import { log } from "../logger/index.js";
import { SECRETS_VAULT_FILE } from "../paths/config-dir.js";
import {
  biometricReauthCancelMark,
  cancelBiometricEmbedded,
  reauthenticateWithBiometrics,
  reauthenticateWithBiometricsEmbedded,
} from "../secrets/biometric/index.js";
import type { BiometricReauthOutcome } from "../secrets/biometric/service.js";
import { checkUnlockAllowed, recordUnlockFailure, recordUnlockSuccess } from "../secrets/unlock-throttle.js";
import { verifySpendReauth } from "../spend-limits/reauth.js";
import {
  readSpendLimitsView,
  setSpendPause,
  updateSpendLimits,
  type SpendLimitsServiceDeps,
} from "../spend-limits/service.js";
import { withEmbeddedTouch } from "./biometric-unlock.js";
import { registerHandler } from "./register-handler.js";

async function repo(): Promise<typeof import("@vex-agent/db/repos/spend-limits.js")> {
  return import("@vex-agent/db/repos/spend-limits.js");
}

/**
 * The touch for a change sent from `sender`: silent over `rect`, or the
 * sheet. `cancelMark` was read as the request arrived, so a stop the dialog
 * sends after it refuses this glyph even before it listens.
 */
function touchFor(
  sender: WebContents,
  cancelMark: number,
): (rect: BiometricEmbeddedRect | null) => Promise<BiometricReauthOutcome> {
  return (rect) =>
    rect === null
      ? reauthenticateWithBiometrics()
      : withEmbeddedTouch(sender, rect, "reauth", (place) => reauthenticateWithBiometricsEmbedded(place, cancelMark));
}

async function serviceDeps(sender: WebContents, cancelMark: number): Promise<SpendLimitsServiceDeps> {
  const spendLimits = await repo();
  return {
    readRow: () => spendLimits.readSpendLimits(),
    writeRow: (input) => spendLimits.writeSpendLimits(input),
    usedLast24hUsd: () => spendLimits.usedLast24hUsd(),
    conflictOf: (cause) => (cause instanceof spendLimits.SpendLimitsRevisionConflict ? cause.current : null),
    isInvalid: (cause) => cause instanceof spendLimits.SpendLimitsInvalid,
    reauth: (reauth) =>
      verifySpendReauth(reauth, {
        throttle: { check: checkUnlockAllowed, failure: recordUnlockFailure, success: recordUnlockSuccess },
        verifyPassword: (secret) => verifySecretVaultPassword(secret, { filePath: SECRETS_VAULT_FILE }),
        isWrongPassword: (cause) => cause instanceof LocalSecretVaultError && cause.code === "invalid_password",
        isVaultMissing: (cause) => cause instanceof LocalSecretVaultError && cause.code === "missing",
        reauthenticateWithBiometrics: touchFor(sender, cancelMark),
        cancelTouch: () => cancelBiometricEmbedded("password_reauth", "reauth"),
        warn: (message) => log.warn(message),
      }),
    audit: (event) => recordAuditAfterCommit(event),
    isExecutionGateOpen,
    executionGateRefusal: (correlationId) => executionGateRefusal("settings", correlationId),
    biometricName: () => (process.platform === "win32" ? "Windows Hello" : "Touch ID"),
  };
}

function unexpected(operation: string, correlationId: string): VexError {
  log.warn(`[ipc:vex:settings:${operation}] failed correlationId=${correlationId}`);
  return {
    code: "internal.unexpected",
    domain: "settings",
    message: "Vex could not reach your spending limits. Nothing was changed.",
    retryable: true,
    userActionable: false,
    redacted: true,
    correlationId,
  };
}

export function registerSpendLimitsSettingsHandlers(): Array<() => void> {
  return [
    registerHandler({
      channel: CH.settings.getSpendLimits,
      domain: "settings",
      inputSchema: getSpendLimitsInputSchema,
      outputSchema: spendLimitsViewSchema,
      handle: async (_input, ctx): Promise<Result<SpendLimitsView>> => {
        const db = await ensureEngineDbUrl(ctx.requestId);
        if (!db.ok) return db;
        try {
          return await readSpendLimitsView(await serviceDeps(ctx.event.sender, -1));
        } catch {
          return err(unexpected("getSpendLimits", ctx.requestId));
        }
      },
    }),

    registerHandler({
      channel: CH.settings.updateSpendLimits,
      domain: "settings",
      inputSchema: updateSpendLimitsInputSchema,
      outputSchema: spendLimitsViewSchema,
      handle: async (input, ctx): Promise<Result<SpendLimitsView>> => {
        // Before anything is awaited: see `touchFor`.
        const cancelMark = biometricReauthCancelMark();
        const db = await ensureEngineDbUrl(ctx.requestId);
        if (!db.ok) return db;
        try {
          return await updateSpendLimits(input, await serviceDeps(ctx.event.sender, cancelMark), ctx.requestId);
        } catch {
          return err(unexpected("updateSpendLimits", ctx.requestId));
        }
      },
    }),

    registerHandler({
      channel: CH.settings.setSpendPause,
      domain: "settings",
      inputSchema: setSpendPauseInputSchema,
      outputSchema: spendLimitsViewSchema,
      handle: async (input, ctx): Promise<Result<SpendLimitsView>> => {
        // Before anything is awaited: see `touchFor`.
        const cancelMark = biometricReauthCancelMark();
        const db = await ensureEngineDbUrl(ctx.requestId);
        if (!db.ok) return db;
        try {
          return await setSpendPause(input, await serviceDeps(ctx.event.sender, cancelMark), ctx.requestId);
        } catch {
          return err(unexpected("setSpendPause", ctx.requestId));
        }
      },
    }),
  ];
}
